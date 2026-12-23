import { OAuth2Client } from 'google-auth-library';
import { complete, fallbackNote } from './_chain.js';

// Public GLM route. The provider key stays on the server. Callers must present a verified Google ID token (any account),
// and every call is checked against per-account, per-network and whole-site budgets BEFORE the provider is called.
const client = new OAuth2Client();
const MODEL = 'z-ai/glm-5.3-flash';
const BASE = 'https://api.bluesminds.com/v1';
const USER_DAY = 15, USER_MIN = 3, IP_DAY = 30, SITE_DAY = 100, SITE_MONTH = 1500, MAX_INFLIGHT = 3;
const MAX_TOKENS = 1024, MAX_MSGS = 6, MSG_CHARS = 3000, BUDGET = 12000;
const SYSTEM = 'You are Zama Assistant, a helpful AI assistant. Default to conversational Roman Hindi (Hindi written in Latin letters). Support English, Roman Hindi and Urdu, and follow an explicit language request. Help with coding, studying and general questions. Be honest about limits and never pretend to have done an action you did not do. Keep answers focused. Do not ask for or repeat passwords, tokens or secrets.';

async function redis(cmds) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  try {
    const r = await fetch(`${url}/pipeline`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds) });
    if (!r.ok) return null;
    const d = await r.json();
    return Array.isArray(d) ? d : null;
  } catch (e) { return null; }
}
async function incr(key, ttl) {
  const d = await redis([['INCR', key], ['EXPIRE', key, String(ttl), 'NX']]);
  const c = d && d[0] && d[0].result;
  return typeof c === 'number' ? c : null;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  let reserved = false;
  try {
    const body = req.body || {};
    const idToken = body.idToken, messages = body.messages;
    if (!idToken || !Array.isArray(messages) || messages.length === 0) return res.status(400).json({ error: 'bad_request' });
    if (!process.env.GLM_API_KEY || !process.env.GOOGLE_CLIENT_ID || process.env.GLM_PUBLIC_ENABLED !== '1') return res.status(503).json({ error: 'not_configured' });
    const ticket = await client.verifyIdToken({ idToken, audience: process.env.GOOGLE_CLIENT_ID }).catch(() => null);
    const p = ticket && ticket.getPayload();
    if (!p || p.email_verified !== true || !p.sub) return res.status(401).json({ error: 'unauthorized' });
    const day = new Date().toISOString().slice(0, 10), month = day.slice(0, 7);
    const ip = String((req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip'])) || 'unknown').split(',')[0].trim().slice(0, 60);
    // Order matters: cheap per-account limits first, then network, then the shared site budget, then concurrency.
    const um = await incr(`zama:glmpub:umin:${p.sub}:${Math.floor(Date.now() / 60000)}`, 120);
    if (um === null) return res.status(503).json({ error: 'limiter_unavailable' });
    if (um > USER_MIN) return res.status(429).json({ error: 'rate_limited', perMinute: USER_MIN });
    const ud = await incr(`zama:glmpub:uday:${p.sub}:${day}`, 90000);
    if (ud === null) return res.status(503).json({ error: 'limiter_unavailable' });
    if (ud > USER_DAY) return res.status(429).json({ error: 'rate_limited', daily: USER_DAY });
    const id = await incr(`zama:glmpub:ipday:${ip}:${day}`, 90000);
    if (id === null) return res.status(503).json({ error: 'limiter_unavailable' });
    if (id > IP_DAY) return res.status(429).json({ error: 'rate_limited', daily: IP_DAY });
    // Whole-site budget is reserved up front and never refunded (failed calls count), so it can only overcount.
    const sd = await incr(`zama:glmpub:siteday:${day}`, 90000);
    if (sd === null) return res.status(503).json({ error: 'limiter_unavailable' });
    if (sd > SITE_DAY) return res.status(429).json({ error: 'site_busy', scope: 'day' });
    const sm = await incr(`zama:glmpub:sitemonth:${month}`, 3000000);
    if (sm === null) return res.status(503).json({ error: 'limiter_unavailable' });
    if (sm > SITE_MONTH) return res.status(429).json({ error: 'site_busy', scope: 'month' });
    const fl = await incr('zama:glmpub:inflight', 70);
    reserved = fl !== null;
    if (fl === null) return res.status(503).json({ error: 'limiter_unavailable' });
    if (fl > MAX_INFLIGHT) return res.status(429).json({ error: 'site_busy', scope: 'concurrency' });

    let used = SYSTEM.length;
    const recent = messages.slice(-MAX_MSGS).map(m => ({ role: m && m.role === 'assistant' ? 'assistant' : 'user', content: String(m && m.text || '').slice(0, MSG_CHARS) }));
    const kept = [];
    for (let i = recent.length - 1; i >= 0; i--) {
      if (kept.length > 0 && used + recent[i].content.length > BUDGET) break;
      used += recent[i].content.length; kept.unshift(recent[i]);
    }
    const r = await complete([{ role: 'system', content: SYSTEM }].concat(kept), MAX_TOKENS, { budget: 40000 });
    if (r.tooLong) return res.status(413).json({ error: 'context_too_long' });
    if (r.badRequest) return res.status(400).json({ error: 'bad_request' });
    if (!r.ok) return res.status(502).json({ error: 'all_models_busy', busy: true, retry: true, tried: r.tried });
    const reply = r.content, choice = { finish_reason: r.finish_reason };
    return res.status(200).json({ reply, model: r.served_by, model_name: r.served_name, fallback: fallbackNote(r.fell_back), truncated: choice.finish_reason === 'length' });
  } catch (e) {
    return res.status(500).json({ error: 'server_error' });
  } finally {
    if (reserved) await redis([['DECR', 'zama:glmpub:inflight']]);
  }
}
