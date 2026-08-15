const { isAuthenticated } = require('../server/admin-auth');

const STATUSES = new Set(['new', 'reviewing', 'contacted', 'qualified', 'closed']);
const WINDOW_MS = 60_000;
const MAX_SUBMISSIONS = 5;
const rateLimits = globalThis.__jsvaContactLimits || new Map();
globalThis.__jsvaContactLimits = rateLimits;

function clientIp(request) {
  return String(request.headers['x-forwarded-for'] || request.socket?.remoteAddress || 'unknown').split(',')[0].trim();
}

function rateLimited(ip) {
  const now = Date.now();
  const recent = (rateLimits.get(ip) || []).filter((time) => now - time < WINDOW_MS);
  recent.push(now);
  rateLimits.set(ip, recent);
  return recent.length > MAX_SUBMISSIONS;
}

function clean(value, max = 500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function emailValid(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
}

function supabaseConfig() {
  const url = String(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
  return { configured: Boolean(url && key), key, url };
}

async function supabase(path, options = {}) {
  const config = supabaseConfig();
  if (!config.configured) throw new Error('Database is not configured.');
  const result = await fetch(`${config.url}/rest/v1/${path}`, {
    ...options,
    headers: {
      apikey: config.key,
      Authorization: `Bearer ${config.key}`,
      'Content-Type': 'application/json',
      ...options.headers
    }
  });
  const data = await result.json().catch(() => null);
  if (!result.ok) {
    console.error('Supabase request failed', result.status, data?.code || data?.message || 'unknown');
    throw new Error('Database request failed.');
  }
  return data;
}

async function notifyByEmail(application) {
  const configuredRecipient = process.env.CONTACT_EMAIL || 'jsvirtuassistsolutions@gmail.com';
  const recipient = emailValid(configuredRecipient) ? configuredRecipient : 'jsvirtuassistsolutions@gmail.com';
  const siteUrl = process.env.SITE_URL || 'https://jsvirtuassist.vercel.app';
  const result = await fetch(`https://formsubmit.co/ajax/${recipient}`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Origin: siteUrl, Referer: `${siteUrl}/` },
    body: JSON.stringify({ ...application, _subject: 'New website inquiry — JS VirtuAssist Solutions', _template: 'table' })
  });
  const data = await result.json().catch(() => ({}));
  return result.ok && data.success !== false && data.success !== 'false';
}

async function createApplication(request, response) {
  if (rateLimited(clientIp(request))) return response.status(429).json({ error: 'Too many submissions. Please wait a minute.' });
  const body = request.body || {};
  if (clean(body._honey, 100)) return response.status(200).json({ success: true });

  const application = {
    name: clean(body.name, 120),
    email: clean(body.email, 254).toLowerCase(),
    business: clean(body.business, 160) || null,
    service: clean(body.service, 120) || 'Not sure yet',
    message: clean(body.message, 4000),
    source: 'website'
  };
  if (!application.name || !emailValid(application.email) || !application.message) {
    return response.status(400).json({ error: 'Please provide your name, a valid email, and a message.' });
  }

  const config = supabaseConfig();
  if (config.configured) {
    await supabase('applications', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(application)
    });
  }

  let emailSent = false;
  try { emailSent = await notifyByEmail(application); } catch (error) { console.error('Email notification failed', error?.message || error); }
  if (!config.configured && !emailSent) return response.status(503).json({ error: 'Submission delivery is not configured.' });
  return response.status(201).json({ success: true, saved: config.configured, emailSent });
}

async function adminRequest(request, response) {
  if (!isAuthenticated(request)) return response.status(401).json({ error: 'Authentication required.' });

  if (request.method === 'GET') {
    const data = await supabase('applications?select=*&order=created_at.desc&limit=500');
    return response.status(200).json({ applications: data });
  }

  const id = clean(request.body?.id, 80);
  if (!/^[0-9a-f-]{36}$/i.test(id)) return response.status(400).json({ error: 'Invalid application.' });

  if (request.method === 'PATCH') {
    const status = clean(request.body?.status, 30);
    if (!STATUSES.has(status)) return response.status(400).json({ error: 'Invalid status.' });
    const notes = clean(request.body?.notes, 5000) || null;
    await supabase(`applications?id=eq.${id}`, {
      method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status, notes, updated_at: new Date().toISOString() })
    });
    return response.status(200).json({ success: true });
  }

  if (request.method === 'DELETE') {
    await supabase(`applications?id=eq.${id}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    return response.status(200).json({ success: true });
  }

  response.setHeader('Allow', 'GET, POST, PATCH, DELETE');
  return response.status(405).json({ error: 'Method not allowed.' });
}

module.exports = async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    if (request.method === 'POST') return await createApplication(request, response);
    return await adminRequest(request, response);
  } catch (error) {
    console.error('Applications endpoint error', error?.message || error);
    return response.status(500).json({ error: error?.message === 'Database is not configured.' ? error.message : 'The request could not be completed.' });
  }
};
