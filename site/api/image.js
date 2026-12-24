import { OAuth2Client } from 'google-auth-library';

// Free image making through Agnes AI (agnes-image-2.5-flash). The key stays on the server.
// This is an EXTRA capability, never a replacement for chat: a busy or broken Agnes queue
// answers with a clear error instead of hanging, and the chat chain is untouched by it.
const client = new OAuth2Client();
const MODEL = process.env.AGNES_IMAGE_MODEL || 'agnes-image-2.5-flash';
const BASE = process.env.AGNES_BASE_URL || 'https://apihub.agnes-ai.com/v1';
const OWNER_DAY = 40, USER_DAY = 5, USER_MIN = 2, MAX_PROMPT = 1200;

async function incr(key, ttl) {
  const url = process.env.UPSTASH_REDIS_REST_URL, token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  try {
    const r = await fetch(`${url}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([['INCR', key], ['EXPIRE', key, String(ttl), 'NX']])
    });
    if (!r.ok) return null;
    const d = await r.json();
    const c = d && d[0] && d[0].result;
    return typeof c === 'number' ? c : null;
  } catch (e) { return null; }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  try {
    const body = req.body || {};
    const idToken = body.idToken;
    const prompt = String(body.prompt || '').trim().slice(0, MAX_PROMPT);
    if (!idToken || !prompt) return res.status(400).json({ error: 'bad_request' });
    const key = process.env.AGNES_API_KEY;
    if (!key || !process.env.GOOGLE_CLIENT_ID) return res.status(503).json({ error: 'image_not_configured' });

    const ticket = await client.verifyIdToken({ idToken, audience: process.env.GOOGLE_CLIENT_ID }).catch(() => null);
    const p = ticket && ticket.getPayload();
    if (!p || p.email_verified !== true || !p.sub) return res.status(401).json({ error: 'unauthorized' });
    const owner = !!process.env.ALLOWED_EMAIL && p.email === process.env.ALLOWED_EMAIL;

    const day = new Date().toISOString().slice(0, 10);
    const um = await incr(`zama:img:min:${p.sub}:${Math.floor(Date.now() / 60000)}`, 120);
    if (um === null) return res.status(503).json({ error: 'limiter_unavailable' });
    if (um > USER_MIN) return res.status(429).json({ error: 'rate_limited', perMinute: USER_MIN, daily: owner ? OWNER_DAY : USER_DAY });
    const ud = await incr(`zama:img:day:${p.sub}:${day}`, 90000);
    if (ud === null) return res.status(503).json({ error: 'limiter_unavailable' });
    const cap = owner ? OWNER_DAY : USER_DAY;
    if (ud > cap) return res.status(429).json({ error: 'rate_limited', daily: cap });

    const ac = new AbortController();
    const tm = setTimeout(() => ac.abort(), 52000);
    let r = null, raw = '';
    try {
      r = await fetch(`${BASE}/images/generations`, {
        method: 'POST',
        signal: ac.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: MODEL, prompt, size: '1024x1024', n: 1, extra_body: { response_format: 'url' } })
      });
      raw = await r.text();
    } finally { clearTimeout(tm); }

    let j = null;
    try { j = JSON.parse(raw); } catch (e) {}
    if (r.status === 429 || r.status === 503 || r.status >= 500) {
      return res.status(503).json({ error: 'site_busy', retry: true, status: r.status });
    }
    const item = j && Array.isArray(j.data) ? j.data[0] : null;
    const url = item && (item.url || (item.b64_json ? 'data:image/png;base64,' + item.b64_json : null));
    if (!url) return res.status(502).json({ error: 'image_failed', status: r.status });
    return res.status(200).json({ url, model: MODEL, owner });
  } catch (e) {
    return res.status(502).json({ error: 'image_failed' });
  }
}
