import { createHash, timingSafeEqual } from 'node:crypto';

// Zama AI Gateway: one OpenAI-style endpoint for all of Mohd's apps and sites.
// Provider keys stay on the server. Callers need the gateway key. Routes to free/credit-backed models only.
import { complete, status } from './_chain.js';
const MODELS = { 'zama-auto': true, 'glm-flash': true };
const PER_MIN = 20, PER_DAY = 600, MAX_TOKENS_CAP = 4096, MAX_BODY_MSGS = 40, MSG_CHARS = 12000;

async function redis(cmds) {
  const url = process.env.UPSTASH_REDIS_REST_URL, token = process.env.UPSTASH_REDIS_REST_TOKEN;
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
function authOk(req) {
  const want = process.env.GATEWAY_KEY || '';
  const h = String((req.headers && req.headers.authorization) || '');
  const got = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!want || !got) return false;
  const a = createHash('sha256').update(got).digest(), b = createHash('sha256').update(want).digest();
  return timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  const path = String(req.url || '').split('?')[0];
  if (req.method === 'GET' && /\/health$/.test(path)) return res.status(200).json({ ok: true, service: 'zama-ai-gateway', providers: await status() });
  if (!authOk(req)) return res.status(401).json({ error: { message: 'invalid_key', type: 'auth' } });
  if (req.method === 'GET' && /\/models$/.test(path)) return res.status(200).json({ object: 'list', data: Object.keys(MODELS).map(id => ({ id, object: 'model', owned_by: 'zama' })) });
  if (req.method !== 'POST') return res.status(405).json({ error: { message: 'method_not_allowed' } });
  try {
    const body = req.body || {};
    const spec = MODELS[body.model || 'zama-auto'];
    if (!spec) return res.status(400).json({ error: { message: 'unknown_model', models: Object.keys(MODELS) } });
    if (!Array.isArray(body.messages) || !body.messages.length) return res.status(400).json({ error: { message: 'messages_required' } });
    const day = new Date().toISOString().slice(0, 10);
    const m = await incr(`zama:gw:min:${Math.floor(Date.now() / 60000)}`, 120);
    const d = await incr(`zama:gw:day:${day}`, 90000);
    if (m === null || d === null) return res.status(503).json({ error: { message: 'limiter_unavailable' } });
    if (m > PER_MIN || d > PER_DAY) return res.status(429).json({ error: { message: 'rate_limited', perMin: PER_MIN, perDay: PER_DAY } });
    const msgs = body.messages.slice(-MAX_BODY_MSGS).map(x => ({ role: ['system', 'assistant', 'user'].includes(x && x.role) ? x.role : 'user', content: String(x && x.content || '').slice(0, MSG_CHARS) }));
    const out = { model: spec.model, messages: msgs, max_tokens: Math.min(parseInt(body.max_tokens || 1024, 10) || 1024, MAX_TOKENS_CAP) };
    if (typeof body.temperature === 'number') out.temperature = body.temperature;
    const r = await complete(msgs, out.max_tokens);
    if (r.tooLong) return res.status(413).json({ error: { message: 'context_too_long' } });
    if (!r.ok) return res.status(503).json({ error: { message: 'all_providers_failed', tried: r.tried } });
    return res.status(200).json({ id: 'zgw-' + Date.now(), object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: body.model || 'zama-auto', served_by: r.served_by, choices: [{ index: 0, message: { role: 'assistant', content: r.content }, finish_reason: r.finish_reason }], usage: r.usage });
  } catch (e) { return res.status(500).json({ error: { message: 'server_error' } }); }
}
