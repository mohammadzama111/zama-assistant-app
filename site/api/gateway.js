import { createHash, timingSafeEqual, randomBytes } from 'node:crypto';

// Zama AI Gateway: one OpenAI-style endpoint for all of Mohd's apps and sites.
// Provider keys stay on the server. Callers need the gateway key. Routes to free/credit-backed models only.
import { complete, status, fallbackNote, ORDER } from './_chain.js';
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
function bearer(req) { const h = String((req.headers && req.headers.authorization) || ''); return h.startsWith('Bearer ') ? h.slice(7).trim() : ''; }
const sha = x => createHash('sha256').update(x).digest('hex');
function isMaster(got) {
  const want = process.env.GATEWAY_KEY || '';
  if (!want || !got) return false;
  return timingSafeEqual(createHash('sha256').update(got).digest(), createHash('sha256').update(want).digest());
}
// Returns { master:true } or { id,label,perMin,perDay } for a user key, else null
async function whoami(req) {
  const got = bearer(req);
  if (!got) return null;
  if (isMaster(got)) return { master: true, id: 'master', perMin: PER_MIN, perDay: PER_DAY };
  if (!/^zgw_[A-Za-z0-9]{32,}$/.test(got)) return null;
  const d = await redis([['HGET', 'zama:gw:keys', sha(got)]]);
  const raw = d && d[0] && d[0].result;
  if (!raw) return null;
  try { const k = JSON.parse(raw); if (k.revoked) return null; return { id: sha(got).slice(0, 12), label: k.label, perMin: k.perMin || 10, perDay: k.perDay || 200 }; } catch (e) { return null; }
}
async function admin(req, res, path) {
  if (req.method === 'GET') {
    const d = await redis([['HGETALL', 'zama:gw:keys']]); const arr = (d && d[0] && d[0].result) || []; const keys = [];
    for (let i = 0; i < arr.length; i += 2) { try { const k = JSON.parse(arr[i + 1]); keys.push({ id: arr[i].slice(0, 12), label: k.label, perMin: k.perMin, perDay: k.perDay, created: k.created, revoked: !!k.revoked }); } catch (e) {} }
    return res.status(200).json({ keys });
  }
  const b = req.body || {};
  if (req.method === 'POST') {
    const label = String(b.label || '').replace(/[^\w .-]/g, '').slice(0, 40);
    if (!label) return res.status(400).json({ error: { message: 'label_required' } });
    const perMin = Math.min(Math.max(parseInt(b.perMin || 10, 10) || 10, 1), PER_MIN), perDay = Math.min(Math.max(parseInt(b.perDay || 200, 10) || 200, 1), PER_DAY);
    const key = 'zgw_' + randomBytes(24).toString('base64url').replace(/[-_]/g, 'x');
    const r = await redis([['HSET', 'zama:gw:keys', sha(key), JSON.stringify({ label, perMin, perDay, created: new Date().toISOString() })]]);
    if (!r) return res.status(503).json({ error: { message: 'store_unavailable' } });
    return res.status(200).json({ key, label, perMin, perDay, note: 'Shown once. Save it now.' });
  }
  if (req.method === 'DELETE') {
    const id = String(b.id || '');
    const d = await redis([['HGETALL', 'zama:gw:keys']]); const arr = (d && d[0] && d[0].result) || [];
    for (let i = 0; i < arr.length; i += 2) if (id && arr[i].startsWith(id)) { const k = JSON.parse(arr[i + 1]); k.revoked = true; await redis([['HSET', 'zama:gw:keys', arr[i], JSON.stringify(k)]]); return res.status(200).json({ revoked: id }); }
    return res.status(404).json({ error: { message: 'not_found' } });
  }
  return res.status(405).json({ error: { message: 'method_not_allowed' } });
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  const path = String(req.url || '').split('?')[0];
  if (req.method === 'GET' && /\/health$/.test(path)) return res.status(200).json({ ok: true, service: 'zama-ai-gateway', auto_switch: true, order: ORDER, providers: await status() });
  const who = await whoami(req);
  if (!who) return res.status(401).json({ error: { message: 'invalid_key', type: 'auth' } });
  if (/\/admin\/keys$/.test(path)) { if (!who.master) return res.status(403).json({ error: { message: 'admin_only' } }); return admin(req, res, path); }
  if (req.method === 'GET' && /\/models$/.test(path)) return res.status(200).json({ object: 'list', data: Object.keys(MODELS).map(id => ({ id, object: 'model', owned_by: 'zama' })) });
  if (req.method !== 'POST') return res.status(405).json({ error: { message: 'method_not_allowed' } });
  try {
    const body = req.body || {};
    const spec = MODELS[body.model || 'zama-auto'];
    if (!spec) return res.status(400).json({ error: { message: 'unknown_model', models: Object.keys(MODELS) } });
    if (!Array.isArray(body.messages) || !body.messages.length) return res.status(400).json({ error: { message: 'messages_required' } });
    const day = new Date().toISOString().slice(0, 10);
    const m = await incr(`zama:gw:min:${who.id}:${Math.floor(Date.now() / 60000)}`, 120);
    const d = await incr(`zama:gw:day:${who.id}:${day}`, 90000);
    if (m === null || d === null) return res.status(503).json({ error: { message: 'limiter_unavailable' } });
    if (m > who.perMin || d > who.perDay) return res.status(429).json({ error: { message: 'rate_limited', perMin: who.perMin, perDay: who.perDay } });
    const msgs = body.messages.slice(-MAX_BODY_MSGS).map(x => ({ role: ['system', 'assistant', 'user'].includes(x && x.role) ? x.role : 'user', content: String(x && x.content || '').slice(0, MSG_CHARS) }));
    const out = { model: spec.model, messages: msgs, max_tokens: Math.min(parseInt(body.max_tokens || 1024, 10) || 1024, MAX_TOKENS_CAP) };
    if (typeof body.temperature === 'number') out.temperature = body.temperature;
    const force = (who.master && typeof body.provider === 'string' && /^[a-z0-9-]{2,40}$/.test(body.provider)) ? body.provider : null;
    const r = await complete(msgs, out.max_tokens, { budget: 42000, force });
    if (r.tooLong) return res.status(413).json({ error: { message: 'context_too_long' } });
    if (r.badRequest) return res.status(400).json({ error: { message: 'bad_request', detail: r.message } });
    if (!r.ok) return res.status(503).json({ error: { message: 'all_models_busy', retry: true, tried: r.tried } });
    return res.status(200).json({ id: 'zgw-' + Date.now(), object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: body.model || 'zama-auto', served_by: r.served_by, served_name: r.served_name, fell_back: r.fell_back, fallback: fallbackNote(r.fell_back), choices: [{ index: 0, message: { role: 'assistant', content: r.content }, finish_reason: r.finish_reason }], usage: r.usage });
  } catch (e) { return res.status(500).json({ error: { message: 'server_error' } }); }
}
