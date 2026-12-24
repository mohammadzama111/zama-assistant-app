// Shared self-healing model chain used by the gateway, the assistant chat and the build routes.
// Fixed order: Gemini Flash -> Gemma -> Nemotron -> Agnes -> Pollinations -> GLM (Bluesminds credit, LAST resort only,
// so a paid model is never used while a free one can answer).
// One attempt per model per message. Switch on quota (402/429), key problem (401/403), 5xx, timeout,
// network error, an empty or malformed answer, or a provider-side 400 (unknown/retired model).
// Never switch on the user's own 400: that is returned as badRequest and reported to the caller.
// Each model has a short timeout and every message has a hard budget, so a reply never hangs while five
// providers time out in a row. A failed provider rests on a short cooldown, and the chain ignores cooldowns
// when every provider is resting, so it heals itself.

const CHAIN = [
  { id: 'gemini-flash', label: 'Gemini Flash', free: true, base: 'https://generativelanguage.googleapis.com/v1beta/openai', key: () => process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || 'gemini-2.0-flash', timeout: 10000 },
  { id: 'openrouter-gemma', label: 'Gemma', free: true, base: 'https://openrouter.ai/api/v1', key: () => process.env.OPENROUTER_API_KEY, model: 'google/gemma-4-31b-it:free', timeout: 8000 },
  { id: 'openrouter-nemotron', label: 'Nemotron', free: true, base: 'https://openrouter.ai/api/v1', key: () => process.env.OPENROUTER_API_KEY, model: 'nvidia/nemotron-3-ultra-550b-a55b:free', timeout: 8000 },
  // Agnes AI free tier: OpenAI-compatible, ~20 requests/minute per key, shared queue that answers 503 at peak.
  // A 503 is a 'server' failure, so the chain moves straight on to the next provider instead of retrying here.
  { id: 'agnes-flash', label: 'Agnes 3.0 Flash', free: true, base: process.env.AGNES_BASE_URL || 'https://apihub.agnes-ai.com/v1', key: () => process.env.AGNES_API_KEY, model: process.env.AGNES_TEXT_MODEL || 'agnes-3.0-flash', timeout: 9000 },
  { id: 'pollinations', label: 'Pollinations', free: true, base: 'https://text.pollinations.ai', path: '/openai', key: () => 'none', model: 'openai', timeout: 10000 },
  { id: 'bluesminds-glm', label: 'GLM (Bluesminds)', free: false, base: 'https://api.bluesminds.com/v1', key: () => process.env.GLM_API_KEY, model: 'z-ai/glm-5.3-flash', timeout: 12000 }
];
export const ORDER = CHAIN.map(p => ({ id: p.id, label: p.label, free: p.free }));
const COOLDOWN = 90;    // seconds a failed provider rests
const BUDGET = 38000;   // hard ms for one message across all providers
const MIN_SLOT = 4500;  // do not start a provider with less time than this left
const MAX_BUDGET = 55000;

export async function redis(cmds) {
  const url = process.env.UPSTASH_REDIS_REST_URL, token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  try {
    const r = await fetch(`${url}/pipeline`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds) });
    if (!r.ok) return null;
    const d = await r.json();
    return Array.isArray(d) ? d : null;
  } catch (e) { return null; }
}

export function providerName(id) {
  const p = CHAIN.find(x => x.id === id);
  return p ? p.label : String(id || '');
}

// One attempt against one provider. Returns {ok, content} or {reason} or {fatal} or {tooLong}.
async function hop(p, out, budget, t0) {
  const left = budget - (Date.now() - t0);
  const ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), Math.min(p.timeout, Math.max(1200, left)));
  try {
    const g = await fetch(p.base + (p.path || '/chat/completions'), {
      method: 'POST', signal: ac.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.key()}` },
      body: JSON.stringify(Object.assign({}, out, { model: p.model }))
    });
    const raw = await g.text();
    let gj = null;
    try { gj = JSON.parse(raw); } catch (e) {}
    const choice = gj && Array.isArray(gj.choices) ? gj.choices[0] : null;
    const msg = choice && choice.message;
    let text = msg ? (typeof msg.content === 'string' ? msg.content : Array.isArray(msg.content) ? msg.content.map(c => (c && c.text) || '').join('') : '') : '';
    text = String(text || '').trim();
    if (g.ok && text) return { ok: true, content: text, finish_reason: (choice && choice.finish_reason) || 'stop', usage: gj && gj.usage };
    if (g.ok) return { reason: 'empty', status: g.status };
    const em = String((gj && gj.error && (gj.error.message || gj.error.status || gj.error.code)) || raw || '').slice(0, 200);
    const st = g.status;
    if (/context|too long|maximum.*(length|tokens)|token limit|too many tokens/i.test(em)) return { tooLong: true, status: st };
    if (st === 400 || st === 422) {
      // A 400 about the model is the provider's problem (renamed or retired model). Anything else is the
      // caller's own bad request: report it instead of quietly switching to a weaker model.
      if (/model|unsupported|not found|deprecat|unknown/i.test(em)) return { reason: 'model', status: st };
      return { fatal: true, status: st, message: em || 'bad_request' };
    }
    if (st === 401 || st === 403) return { reason: 'auth', status: st };
    if (st === 402 || st === 429) return { reason: 'quota', status: st };
    if (st >= 500) return { reason: 'server', status: st };
    return { reason: 'http' + st, status: st };
  } catch (e) {
    return { reason: e && e.name === 'AbortError' ? 'timeout' : 'net' };
  } finally { clearTimeout(tm); }
}

export async function complete(messages, maxTokens, opts) {
  const want = (opts && Number(opts.budget)) || BUDGET;
  const budget = Math.max(6000, Math.min(want, MAX_BUDGET));
  const t0 = Date.now();
  const out = { messages, max_tokens: maxTokens || 1024 };
  let usable = CHAIN.filter(p => !!p.key());
  // Owner-only diagnostic: force one provider so a single model can be proved on its own.
  // The app itself never sends this; only the gateway master key can ask for it.
  if (opts && opts.force) usable = usable.filter(p => p.id === opts.force);
  if (!usable.length) return { ok: false, tried: ['force:' + ((opts && opts.force) || 'none')], failed: [] };
  const failed = [];
  const cd = await redis(usable.map(p => ['GET', `zama:gw:down:${p.id}`]));
  const resting = new Set(usable.filter((p, i) => cd && cd[i] && cd[i].result).map(p => p.id));
  const attempted = new Set();
  // First pass skips resting providers. If nothing answered and some were resting, a second pass tries them
  // anyway, so a short cooldown can never turn into a hard outage.
  for (const pass of resting.size ? [0, 1] : [0]) {
    for (const p of usable) {
      if (attempted.has(p.id)) continue;
      if (pass === 0 && resting.has(p.id)) continue;
      if (budget - (Date.now() - t0) < MIN_SLOT) break;
      attempted.add(p.id);
      const r = await hop(p, out, budget, t0);
      if (r.ok) {
        return { ok: true, content: r.content, served_by: p.id, served_name: p.label, free: p.free, fell_back: failed, finish_reason: r.finish_reason, usage: r.usage };
      }
      const tried = failed.map(f => f.id + ':' + f.reason);
      if (r.tooLong) return { ok: false, tooLong: true, tried };
      if (r.fatal) return { ok: false, badRequest: true, status: r.status, message: r.message, tried };
      failed.push({ id: p.id, reason: r.reason });
      await redis([['SET', `zama:gw:down:${p.id}`, r.reason, 'EX', String(COOLDOWN)]]);
    }
    if (budget - (Date.now() - t0) < MIN_SLOT) break;
  }
  return { ok: false, tried: failed.map(f => f.id + ':' + f.reason), failed };
}

const WHY = { quota: 'limit reached', auth: 'key problem', server: 'server error', timeout: 'timed out', net: 'network error', empty: 'empty answer', model: 'model unavailable' };

// Short English line naming the models that did not answer, e.g. "Gemini Flash (limit reached)".
export function fallbackNote(fellBack) {
  if (!Array.isArray(fellBack) || !fellBack.length) return null;
  return fellBack.map(f => providerName(f.id) + ' (' + (WHY[f.reason] || f.reason) + ')').join(', ');
}

export async function status() {
  const cd = await redis(CHAIN.map(p => ['GET', `zama:gw:down:${p.id}`]));
  return CHAIN.map((p, i) => {
    const raw = cd && cd[i] && cd[i].result;
    return {
      id: p.id, label: p.label, free: p.free, order: i + 1,
      configured: !!p.key(),
      cooldown: !!raw,
      last: raw && raw !== '1' ? String(raw) : null
    };
  });
}
