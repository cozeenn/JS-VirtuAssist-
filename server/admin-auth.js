const crypto = require('crypto');

const COOKIE_NAME = 'jsva_admin';
const SESSION_SECONDS = 60 * 60 * 8;

function secret() {
  return process.env.ADMIN_SESSION_SECRET || '';
}

function signature(value) {
  return crypto.createHmac('sha256', secret()).update(value).digest('base64url');
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function createSession() {
  const expires = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  return `${expires}.${signature(expires)}`;
}

function parseCookies(request) {
  return String(request.headers.cookie || '').split(';').reduce((cookies, item) => {
    const index = item.indexOf('=');
    if (index > -1) cookies[item.slice(0, index).trim()] = decodeURIComponent(item.slice(index + 1));
    return cookies;
  }, {});
}

function isAuthenticated(request) {
  if (!secret()) return false;
  const token = parseCookies(request)[COOKIE_NAME];
  if (!token) return false;
  const [expires, providedSignature] = token.split('.');
  if (!expires || !providedSignature || Number(expires) <= Math.floor(Date.now() / 1000)) return false;
  return safeEqual(providedSignature, signature(expires));
}

function sessionCookie(token) {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_SECONDS}`;
}

function clearCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

module.exports = { clearCookie, createSession, isAuthenticated, safeEqual, sessionCookie };
