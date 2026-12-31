import { createHash, timingSafeEqual, randomBytes } from 'node:crypto';

// Zama AI Gateway: one OpenAI-style endpoint for all of Mohd's apps and sites.
// Provider keys stay on the server. Callers need the gateway key. Routes to free/credit-backed models only.
import { complete, status, fallbackNote, ORDER } from './_chain.js';
import { answerLocal } from './_local.js';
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


/* ---- real questions for the one-call tests ----
   The old self-test asked the model to echo a fixed string ("ZAMA OK 391"). That proves the pipe is
   open, not that the model can answer anything. These are small questions with one unambiguous
   answer, picked at random per call, so a green result means a real answer came back. */
const QA = [
  { q: 'What is the capital of Japan? Reply with the city name only.', want: /\btokyo\b/i, hint: 'Tokyo' },
  { q: 'What is the capital of Australia? Reply with the city name only.', want: /\bcanberra\b/i, hint: 'Canberra' },
  { q: 'What is the capital of Canada? Reply with the city name only.', want: /\bottawa\b/i, hint: 'Ottawa' },
  { q: 'What is the capital of Brazil? Reply with the city name only.', want: /\bbras[ií]lia\b/i, hint: 'Brasilia' },
  { q: 'What is the capital of Egypt? Reply with the city name only.', want: /\bcairo\b/i, hint: 'Cairo' },
  { q: 'How many days are there in February in a leap year? Reply with the number only.', want: /\b29\b/, hint: '29' },
  { q: 'What is the chemical symbol for gold? Reply with the symbol only.', want: /\bau\b/i, hint: 'Au' },
  { q: 'Which planet is closest to the Sun? Reply with the planet name only.', want: /\bmercury\b/i, hint: 'Mercury' },
  { q: 'How many continents are there on Earth? Reply with the number only.', want: /\b7\b|\bseven\b/i, hint: '7' },
  { q: 'What is the largest ocean on Earth? Reply with the ocean name only.', want: /\bpacific\b/i, hint: 'Pacific' },
  { q: 'What is the capital of France? Reply with the city name only.', want: /\bparis\b/i, hint: 'Paris' },
  { q: 'What is the capital of Italy? Reply with the city name only.', want: /\brome\b/i, hint: 'Rome' },
  { q: 'What is the capital of Spain? Reply with the city name only.', want: /\bmadrid\b/i, hint: 'Madrid' },
  { q: 'What is the capital of Germany? Reply with the city name only.', want: /\bberlin\b/i, hint: 'Berlin' },
  { q: 'What is the capital of Russia? Reply with the city name only.', want: /\bmoscow\b/i, hint: 'Moscow' },
  { q: 'What is the capital of China? Reply with the city name only.', want: /\bbeijing\b/i, hint: 'Beijing' },
  { q: 'What is the capital of Nepal? Reply with the city name only.', want: /\bkathmandu\b/i, hint: 'Kathmandu' },
  { q: 'What is the capital of Sri Lanka? Reply with the city name only.', want: /\b(?:sri )?jayawardenepura\b|\bcolombo\b/i, hint: 'Sri Jayawardenepura Kotte' },
  { q: 'What is the chemical symbol for silver? Reply with the symbol only.', want: /\bag\b/i, hint: 'Ag' },
  { q: 'What is the chemical symbol for iron? Reply with the symbol only.', want: /\bfe\b/i, hint: 'Fe' },
  { q: 'What is the chemical symbol for sodium? Reply with the symbol only.', want: /\bna\b/i, hint: 'Na' },
  { q: 'How many days are there in a normal (non-leap) year? Reply with the number only.', want: /\b365\b/, hint: '365' },
  { q: 'How many hours are there in two days? Reply with the number only.', want: /\b48\b/, hint: '48' },
  { q: 'How many sides does a hexagon have? Reply with the number only.', want: /\b6\b|\bsix\b/i, hint: '6' },
  { q: 'Which planet is known as the Red Planet? Reply with the planet name only.', want: /\bmars\b/i, hint: 'Mars' },
  { q: 'Which is the largest planet in our solar system? Reply with the planet name only.', want: /\bjupiter\b/i, hint: 'Jupiter' },
  { q: 'Which gas do plants take in for photosynthesis? Reply with the gas name only.', want: /\bcarbon dioxide\b|\bco2\b/i, hint: 'Carbon dioxide' },
  { q: 'What is the boiling point of water at sea level in Celsius? Reply with the number only.', want: /\b100\b/, hint: '100' }
];
/* Random, but never the same question twice in a row: a repeated question looks like a cached or
   fake test even when it is honest. */
let lastQa = '';
export function pickQa() {
  if (QA.length < 2) return QA[0];
  let q = QA[Math.floor(Math.random() * QA.length)];
  for (let i = 0; i < 6 && q.q === lastQa; i++) q = QA[Math.floor(Math.random() * QA.length)];
  lastQa = q.q;
  return q;
}
export function judgeQa(qa, text) { return !!(qa && qa.want && qa.want.test(String(text || ''))); }

/* ---- self-test: one real question through the chain, saved, at most once an hour ---- */
const ST_KEY = 'zama:gw:lastselftest', ST_LOCK = 'zama:gw:lastselftest:lock', ST_TTL = 3600;
async function lastSelfTest(res) {
  const d = await redis([['GET', ST_KEY]]);
  let saved = null;
  try { saved = d && d[0] && d[0].result ? JSON.parse(d[0].result) : null; } catch (e) { saved = null; }
  const age = saved && saved.at ? Date.now() - Date.parse(saved.at) : Infinity;
  if (saved && age >= 0 && age < ST_TTL * 1000) return res.status(200).json({ ...saved, cached: true, age_s: Math.round(age / 1000) });
  const lock = await redis([['SET', ST_LOCK, '1', 'NX', 'EX', String(ST_TTL)]]);
  const got = lock && lock[0] && lock[0].result;
  if (!got) {
    if (saved) return res.status(200).json({ ...saved, cached: true, age_s: Math.round(age / 1000), note: 'a newer run is in progress' });
    return res.status(202).json({ ok: false, pending: true, note: 'self-test running or the store is unavailable; ask again shortly' });
  }
  const t0 = Date.now();
  let out;
  const qa = pickQa();
  try {
    const r = await complete([{ role: 'user', content: qa.q }], 24, { budget: 20000 });
    out = {
      ok: !!(r && r.ok), at: new Date().toISOString(), ms: Date.now() - t0,
      asked: qa.q, answered: String((r && r.content) || '').slice(0, 200),
      served_by: (r && r.served_by) || null, served_name: (r && r.served_name) || null,
      /* fell_back used to be flattened to a boolean, which hid WHICH provider failed - the same
         class of bug as the echo test. Report the list, and keep a boolean for old readers. */
      fell_back: Array.isArray(r && r.fell_back) ? r.fell_back : [],
      fell_back_any: !!(r && r.fell_back && (!Array.isArray(r.fell_back) || r.fell_back.length)),
      tried: (r && r.tried) || (r && Array.isArray(r.fell_back) ? r.fell_back.map(f => f.id + ':' + f.reason) : null),
      matched: !!(r && r.ok && judgeQa(qa, r.content)),
      kind: 'real_question', expected: qa.hint,
      /* The live test now answers arithmetic from the local calculator, so it can no longer say
         whether a provider is alive. This is where that is answered: a real model call plus the
         provider list, so a green livetest can never hide a dead provider. */
      provider_health: await status().catch(() => null)
    };
  } catch (e) { out = { ok: false, at: new Date().toISOString(), ms: Date.now() - t0, asked: qa.q, error: 'exception' }; }
  if (out.ok) await redis([['SET', ST_KEY, JSON.stringify(out), 'EX', '86400']]);
  else await redis([['DEL', ST_LOCK]]);
  return res.status(200).json({ ...out, cached: false });
}


/* ---- one-call test: ONE model call, no router call, a real question with a checkable answer ----
   This is the number that matters for latency: everything else (routing, tools) is either free or
   measured elsewhere. Capped like the live test so it cannot be used to burn quota. */
const OC_KEY = 'zama:gw:onecalltest:hour', OC_MAX = 20;
async function oneCallTest(res) {
  const d = await redis([['INCR', OC_KEY], ['EXPIRE', OC_KEY, '3600', 'NX']]);
  const runs = d && d[0] && d[0].result;
  if (typeof runs === 'number' && runs > OC_MAX) return res.status(429).json({ error: { message: 'onecall_limit', perHour: OC_MAX } });
  const qa = pickQa();
  const t0 = Date.now();
  let r = null;
  try { r = await complete([{ role: 'user', content: qa.q }], 24, { budget: 20000 }); } catch (e) { r = null; }
  const answered = String((r && r.content) || '').slice(0, 200);
  const correct = !!(r && r.ok && judgeQa(qa, answered));
  return res.status(200).json({
    ok: correct, at: new Date().toISOString(), ms: Date.now() - t0,
    question: qa.q, expected: qa.hint, answered, correct,
    model_calls: 1, router_calls: 0,
    served_by: (r && r.served_by) || null, served_name: (r && r.served_name) || null,
    runsThisHour: typeof runs === 'number' ? runs : null
  });
}

/* ---- live test: a question that does not exist until someone asks it ---- */
const LT_KEY = 'zama:gw:livetest:hour', LT_MAX = 20;
/* The number must stand alone: 202433 matches "the answer is 202433", but not 2024330 or 1202433. */
/* The last thing the caller said, answered locally when it is arithmetic, a date or a conversion.
   Exported so a test can drive it without a network or a provider key. */
export function localFirstAnswer(messages) {
  const list = Array.isArray(messages) ? messages : [];
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i] && list[i].role === 'user') return answerLocal(list[i].content);
  }
  return null;
}

export function judgeAnswer(expected, answered) {
  const want = String(expected);
  const flat = String(answered || '').replace(/[,_\s]/g, '');
  try { return new RegExp('(?<!\\d)' + want + '(?!\\d)').test(flat); } catch (e) { return flat.indexOf(want) !== -1; }
}
async function liveTest(res) {
  const d = await redis([['INCR', LT_KEY], ['EXPIRE', LT_KEY, '3600', 'NX']]);
  const runs = d && d[0] && d[0].result;
  if (typeof runs === 'number' && runs > LT_MAX) return res.status(429).json({ error: { message: 'selftest_limit', perHour: LT_MAX } });
  const a = 100 + Math.floor(Math.random() * 900), b = 100 + Math.floor(Math.random() * 900);
  const expected = String(a * b);
  const q = `What is ${a} multiplied by ${b}? Reply with the number only, no words.`;
  const t0 = Date.now();
  /* Arithmetic is the calculator's job, never a model's: a model "remembers" the product and was 160
     off on 861*172 (31 Dec 2026). This route now measures the same path a caller's question takes -
     local first, model only for what is left - so the number is exact every time. */
  const loc = answerLocal(q);
  if (loc) {
    const answered = String(loc.answer || '').slice(0, 80);
    const ok = judgeAnswer(expected, answered);
    return res.status(200).json({
      ok, at: new Date().toISOString(), ms: Date.now() - t0,
      question: `${a} * ${b}`, expected, answered,
      served_by: 'local-' + loc.kind, served_name: 'Calculator (local)', runsThisHour: typeof runs === 'number' ? runs : null
    });
  }
  let r = null;
  try {
    r = await complete([{ role: 'user', content: q }], 24, { budget: 20000 });
  } catch (e) { r = null; }
  const answered = String((r && r.content) || '').slice(0, 80);
  const ok = !!(r && r.ok) && judgeAnswer(expected, answered);
  return res.status(200).json({
    ok, at: new Date().toISOString(), ms: Date.now() - t0,
    question: `${a} * ${b}`, expected, answered,
    served_by: (r && r.served_by) || null, served_name: (r && r.served_name) || null,
    runsThisHour: typeof runs === 'number' ? runs : null
  });
}

/* ---- agent test: does the brain pick the right tool by itself, and is the answer the tool's data? ---- */
const LA_KEY = 'zama:gw:lastagenttest', LA_LOCK = 'zama:gw:lastagenttest:lock', LA_FRESH = 3600, LA_LOCK_TTL = 300;
const LA_Q = 'Akbarpur Uttar Pradesh me abhi mausam kaisa hai?';
async function lastAgentTest(res) {
  const d = await redis([['GET', LA_KEY]]);
  let saved = null;
  try { saved = d && d[0] && d[0].result ? JSON.parse(d[0].result) : null; } catch (e) { saved = null; }
  const age = saved && saved.at ? Date.now() - Date.parse(saved.at) : Infinity;
  if (saved && age >= 0 && age < LA_FRESH * 1000) return res.status(200).json({ ...saved, cached: true, age_s: Math.round(age / 1000) });
  const lock = await redis([['SET', LA_LOCK, '1', 'NX', 'EX', String(LA_LOCK_TTL)]]);
  const got = lock && lock[0] && lock[0].result;
  if (!got) {
    if (saved) return res.status(200).json({ ...saved, cached: true, age_s: Math.round(age / 1000), note: 'a newer run is in progress' });
    return res.status(202).json({ ok: false, pending: true, note: 'agent test running or the store is unavailable; ask again in a few minutes' });
  }
  const t0 = Date.now();
  let out;
  try {
    const { runAgent } = await import('./_agent.js');
    const r = await runAgent(LA_Q, { maxSteps: 2 });
    const s = (r && r.steps && r.steps[0]) || {};
    const answer = String((r && r.answer) || '').slice(0, 500);
    const temp = (String(s.preview || '').match(/(-?\d+(?:\.\d+)?)\s*°?C/) || [])[1] || null;
    out = {
      ok: !!(r && r.ok && s.tool && s.tool !== 'none' && s.ok),
      at: new Date().toISOString(), ms: Date.now() - t0, question: LA_Q,
      tool: s.tool || null, args: s.args || null, url: s.url || null, http: s.status || 0,
      preview: s.preview || null, answered: answer,
      served_by: (r && r.served_by) || null, served_name: (r && r.served_name) || null,
      used_tools: !!(r && r.used_tools), data_source: (r && r.data_source) || null,
      matched: !!(temp && answer.indexOf(temp) !== -1)
    };
  } catch (e) { out = { ok: false, at: new Date().toISOString(), ms: Date.now() - t0, question: LA_Q, error: 'exception' }; }
  if (out.ok) await redis([['SET', LA_KEY, JSON.stringify(out), 'EX', '86400']]);
  else await redis([['DEL', LA_LOCK]]);
  return res.status(200).json({ ...out, cached: false });
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  const path = String(req.url || '').split('?')[0];
  if (req.method === 'GET' && /\/health$/.test(path)) return res.status(200).json({ ok: true, service: 'zama-ai-gateway', auto_switch: true, order: ORDER, providers: await status() });
  /* Public self-test: proof the brain really answers, with no key handed out and no provider key
     leaving the server. Runs the chain at most once an hour behind a Redis lock, saves the result,
     and every other call reads that saved result - so it cannot be used to burn quota. */
  if (req.method === 'GET' && /\/lastselftest$/.test(path)) return lastSelfTest(res);
  /* Live test: the question is invented at call time (two random 3-digit numbers), so it cannot be
     cached, hardcoded or answered in advance. Capped at 20 runs an hour. */
  if (req.method === 'GET' && /\/livetest$/.test(path)) return liveTest(res);
  /* One-call latency test: one model call, one real question, and it says whether the answer was right. */
  if (req.method === 'GET' && /\/onecalltest$/.test(path)) return oneCallTest(res);
  /* Agent test: the brain must pick the weather tool by itself and the answer must carry the real
     number the tool returned. Saved like the self-test, so callers cannot burn quota with it. */
  if (req.method === 'GET' && /\/lastagenttest$/.test(path)) return lastAgentTest(res);
  const who = await whoami(req);
  if (!who) return res.status(401).json({ error: { message: 'invalid_key', type: 'auth' } });
  if (/\/admin\/keys$/.test(path)) { if (!who.master) return res.status(403).json({ error: { message: 'admin_only' } }); return admin(req, res, path); }
  if (req.method === 'GET' && /\/models$/.test(path)) return res.status(200).json({ object: 'list', data: Object.keys(MODELS).map(id => ({ id, object: 'model', owned_by: 'zama' })) });
  if (req.method !== 'POST') return res.status(405).json({ error: { message: 'method_not_allowed' } });
  try {
    const body = req.body || {};
    const spec = MODELS[body.model || 'zama-auto'];
    if (!spec) return res.status(400).json({ error: { message: 'unknown_model', models: Object.keys(MODELS) } });
    const isAgent = /\/agent$/.test(path);
    if (!isAgent && (!Array.isArray(body.messages) || !body.messages.length)) return res.status(400).json({ error: { message: 'messages_required' } });
    const day = new Date().toISOString().slice(0, 10);
    const m = await incr(`zama:gw:min:${who.id}:${Math.floor(Date.now() / 60000)}`, 120);
    const d = await incr(`zama:gw:day:${who.id}:${day}`, 90000);
    if (m === null || d === null) return res.status(503).json({ error: { message: 'limiter_unavailable' } });
    if (m > who.perMin || d > who.perDay) return res.status(429).json({ error: { message: 'rate_limited', perMin: who.perMin, perDay: who.perDay } });
    if (isAgent) {
      /* Zama AI's agent route: the brain picks a real tool, the tool fetches real data, and the
         answer is written from that data. The reply carries every step with its URL and status. */
      const q = String(body.question || (Array.isArray(body.messages) && body.messages.length ? body.messages[body.messages.length - 1].content : '') || '').slice(0, 4000);
      if (!q) return res.status(400).json({ error: { message: 'question_required' } });
      const { runAgent } = await import('./_agent.js');
      const out = await runAgent(q, { maxSteps: body.max_steps });
      return res.status(out.ok ? 200 : 503).json(out);
    }
    const msgs = body.messages.slice(-MAX_BODY_MSGS).map(x => ({ role: ['system', 'assistant', 'user'].includes(x && x.role) ? x.role : 'user', content: String(x && x.content || '').slice(0, MSG_CHARS) }));
    const out = { model: spec.model, messages: msgs, max_tokens: Math.min(parseInt(body.max_tokens || 1024, 10) || 1024, MAX_TOKENS_CAP) };
    if (typeof body.temperature === 'number') out.temperature = body.temperature;
    const force = (who.master && typeof body.provider === 'string' && /^[a-z0-9-]{2,40}$/.test(body.provider)) ? body.provider : null;
    /* Arithmetic, today's date and unit conversion are computed here. A model asked 861*172 came back
       147932 instead of 148092; the same question must never depend on the model's luck. */
    const loc = localFirstAnswer(msgs);
    if (loc) {
      return res.status(200).json({
        id: 'zgw-' + Date.now(), object: 'chat.completion', created: Math.floor(Date.now() / 1000),
        model: body.model || 'zama-auto', served_by: 'local-' + loc.kind, served_name: loc.source,
        fell_back: false, fallback: fallbackNote(false),
        choices: [{ index: 0, message: { role: 'assistant', content: loc.answer }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
      });
    }
    const r = await complete(msgs, out.max_tokens, { budget: 42000, force });
    if (r.tooLong) return res.status(413).json({ error: { message: 'context_too_long' } });
    if (r.badRequest) return res.status(400).json({ error: { message: 'bad_request', detail: r.message } });
    if (!r.ok) return res.status(503).json({ error: { message: 'all_models_busy', retry: true, tried: r.tried } });
    return res.status(200).json({ id: 'zgw-' + Date.now(), object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: body.model || 'zama-auto', served_by: r.served_by, served_name: r.served_name, fell_back: r.fell_back, fallback: fallbackNote(r.fell_back), choices: [{ index: 0, message: { role: 'assistant', content: r.content }, finish_reason: r.finish_reason }], usage: r.usage });
  } catch (e) { return res.status(500).json({ error: { message: 'server_error' } }); }
}
