const crypto = require('crypto');
const { clearCookie, createSession, isAuthenticated, safeEqual, sessionCookie } = require('../server/admin-auth');

module.exports = async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (request.method === 'GET') {
    return response.status(200).json({ authenticated: isAuthenticated(request) });
  }

  if (request.method === 'DELETE') {
    response.setHeader('Set-Cookie', clearCookie());
    return response.status(200).json({ success: true });
  }

  if (request.method !== 'POST') {
    response.setHeader('Allow', 'GET, POST, DELETE');
    return response.status(405).json({ error: 'Method not allowed.' });
  }

  if (!process.env.ADMIN_PASSWORD || !process.env.ADMIN_SESSION_SECRET) {
    const missing = [
      !process.env.ADMIN_PASSWORD && 'ADMIN_PASSWORD',
      !process.env.ADMIN_SESSION_SECRET && 'ADMIN_SESSION_SECRET'
    ].filter(Boolean);
    return response.status(503).json({ error: 'Admin access has not been configured.', missing });
  }

  const submitted = crypto.createHash('sha256').update(String(request.body?.password || '')).digest('hex');
  const expected = crypto.createHash('sha256').update(process.env.ADMIN_PASSWORD).digest('hex');
  if (!safeEqual(submitted, expected)) return response.status(401).json({ error: 'Incorrect password.' });

  response.setHeader('Set-Cookie', sessionCookie(createSession()));
  return response.status(200).json({ success: true });
};
