const crypto = require('crypto');
const { isAuthenticated, safeEqual } = require('../server/admin-auth');

const SETTING_ID = 'gmail_refresh_token';
const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

function config() {
  return {
    supabaseUrl: String(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, ''),
    supabaseKey: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '',
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    siteUrl: String(process.env.SITE_URL || 'https://jsvirtuassist.vercel.app').replace(/\/$/, ''),
    sessionSecret: process.env.ADMIN_SESSION_SECRET || '',
    cronSecret: process.env.CRON_SECRET || ''
  };
}

function configured(values) {
  return Boolean(values.supabaseUrl && values.supabaseKey && values.clientId && values.clientSecret && values.sessionSecret);
}

async function database(path, options = {}) {
  const values = config();
  const result = await fetch(`${values.supabaseUrl}/rest/v1/${path}`, {
    ...options,
    headers: { apikey: values.supabaseKey, Authorization: `Bearer ${values.supabaseKey}`, 'Content-Type': 'application/json', ...options.headers }
  });
  const data = await result.json().catch(() => null);
  if (!result.ok) throw new Error(data?.message || 'Database request failed.');
  return data;
}

function encryptionKey() {
  return crypto.createHash('sha256').update(config().sessionSecret).digest();
}

function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `${iv.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}.${encrypted.toString('base64url')}`;
}

function decrypt(value) {
  const [iv, tag, encrypted] = String(value).split('.').map(part => Buffer.from(part, 'base64url'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

function signState(value) {
  return crypto.createHmac('sha256', config().sessionSecret).update(value).digest('base64url');
}

function createState() {
  const value = `${crypto.randomBytes(18).toString('base64url')}.${Math.floor(Date.now() / 1000) + 600}`;
  return `${value}.${signState(value)}`;
}

function validState(state) {
  const parts = String(state || '').split('.');
  if (parts.length !== 3 || Number(parts[1]) < Math.floor(Date.now() / 1000)) return false;
  return safeEqual(parts[2], signState(`${parts[0]}.${parts[1]}`));
}

async function storeRefreshToken(token) {
  await database('integration_settings?on_conflict=id', {
    method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ id: SETTING_ID, value: encrypt(token), updated_at: new Date().toISOString() })
  });
}

async function getRefreshToken() {
  const rows = await database(`integration_settings?id=eq.${SETTING_ID}&select=value&limit=1`);
  return rows?.[0]?.value ? decrypt(rows[0].value) : '';
}

async function accessToken() {
  const values = config();
  const refreshToken = await getRefreshToken();
  if (!refreshToken) throw new Error('Gmail is not connected.');
  const result = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: values.clientId, client_secret: values.clientSecret, refresh_token: refreshToken, grant_type: 'refresh_token' })
  });
  const data = await result.json();
  if (!result.ok || !data.access_token) throw new Error('Gmail authorization has expired. Reconnect Gmail.');
  return data.access_token;
}

function decodeBase64(value) {
  return Buffer.from(String(value || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}

function messageBody(payload) {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) return decodeBase64(payload.body.data);
  for (const part of payload.parts || []) { const text = messageBody(part); if (text) return text; }
  if (payload.body?.data) return decodeBase64(payload.body.data).replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ');
  return '';
}

function header(payload, name) {
  return payload?.headers?.find(item => item.name.toLowerCase() === name.toLowerCase())?.value || '';
}

function sender(value) {
  const match = String(value).match(/^(.*?)\s*<([^>]+)>$/);
  if (match) return { name: match[1].replace(/^"|"$/g, '').trim() || match[2], email: match[2].trim().toLowerCase() };
  const email = String(value).trim().toLowerCase();
  return { name: email.split('@')[0] || 'Email applicant', email };
}

async function gmailRequest(path, token) {
  const result = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, { headers: { Authorization: `Bearer ${token}` } });
  const data = await result.json();
  if (!result.ok) throw new Error(data?.error?.message || 'Gmail request failed.');
  return data;
}

async function syncGmail() {
  const token = await accessToken();
  const query = encodeURIComponent('label:Applications newer_than:30d');
  const list = await gmailRequest(`messages?q=${query}&maxResults=50`, token);
  let imported = 0;
  for (const item of list.messages || []) {
    const message = await gmailRequest(`messages/${item.id}?format=full`, token);
    const from = sender(header(message.payload, 'From'));
    const subject = header(message.payload, 'Subject') || 'Email application';
    const body = messageBody(message.payload).replace(/\r/g, '').trim().slice(0, 3800);
    if (!from.email.includes('@') || !body) continue;
    const result = await fetch(`${config().supabaseUrl}/rest/v1/applications?on_conflict=external_id`, {
      method: 'POST',
      headers: { apikey: config().supabaseKey, Authorization: `Bearer ${config().supabaseKey}`, 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=representation' },
      body: JSON.stringify({ name: from.name.slice(0, 120), email: from.email.slice(0, 254), service: 'Email application', message: `Subject: ${subject}\n\n${body}`, source: 'gmail', external_id: `gmail:${item.id}`, created_at: new Date(Number(message.internalDate)).toISOString() })
    });
    const inserted = await result.json().catch(() => []);
    if (!result.ok) throw new Error(inserted?.message || 'Could not import a Gmail message.');
    if (inserted.length) imported += 1;
  }
  return { imported, scanned: (list.messages || []).length };
}

function authorizedCron(request) {
  const secret = config().cronSecret;
  return Boolean(secret && safeEqual(request.headers.authorization || '', `Bearer ${secret}`));
}

module.exports = async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  const values = config();
  const action = String(request.query?.action || 'status');
  try {
    if (action === 'callback') {
      if (!configured(values) || !validState(request.query?.state) || !request.query?.code) return response.status(400).send('Invalid Gmail authorization request.');
      const redirectUri = `${values.siteUrl}/api/gmail?action=callback`;
      const tokenResult = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code: request.query.code, client_id: values.clientId, client_secret: values.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }) });
      const tokens = await tokenResult.json();
      if (!tokenResult.ok || !tokens.refresh_token) return response.status(400).send('Google did not return a refresh token. Remove the app from your Google account and reconnect.');
      await storeRefreshToken(tokens.refresh_token);
      return response.redirect(302, '/admin.html?gmail=connected');
    }

    const cron = request.method === 'GET' && request.query?.cron === '1';
    if (!cron && !isAuthenticated(request)) return response.status(401).json({ error: 'Authentication required.' });
    if (cron && !authorizedCron(request)) return response.status(401).json({ error: 'Invalid cron authorization.' });
    if (!configured(values)) return response.status(503).json({ error: 'Gmail integration is not configured.' });

    if (action === 'connect') {
      const params = new URLSearchParams({ client_id: values.clientId, redirect_uri: `${values.siteUrl}/api/gmail?action=callback`, response_type: 'code', scope: GMAIL_SCOPE, access_type: 'offline', prompt: 'consent', state: createState(), login_hint: process.env.CONTACT_EMAIL || 'jsvirtuassolutions@gmail.com' });
      return response.status(200).json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${params}` });
    }
    if (request.method === 'POST' || cron) return response.status(200).json({ success: true, ...(await syncGmail()) });
    const connected = Boolean(await getRefreshToken());
    return response.status(200).json({ configured: true, connected });
  } catch (error) {
    console.error('Gmail integration error', error?.message || error);
    return response.status(500).json({ error: error?.message || 'Gmail integration failed.' });
  }
};
