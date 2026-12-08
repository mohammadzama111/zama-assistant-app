// Shared self-healing model chain used by the gateway and the assistant routes.
// Auto fallback chain. Each hop has its own timeout. A provider that fails is put on a short cooldown (circuit breaker)
// so later calls skip it instantly, and it is retried automatically when the cooldown ends.
const CHAIN = [
  { id: 'bluesminds-glm', kind: 'openai', base: 'https://api.bluesminds.com/v1', key: () => process.env.GLM_API_KEY, model: 'z-ai/glm-5.3-flash', timeout: 9000 },
  { id: 'openrouter-nemotron', kind: 'openai', base: 'https://openrouter.ai/api/v1', key: () => process.env.OPENROUTER_API_KEY, model: 'nvidia/nemotron-3-ultra-550b-a55b:free', timeout: 20000 },
  { id: 'openrouter-gemma', kind: 'openai', base: 'https://openrouter.ai/api/v1', key: () => process.env.OPENROUTER_API_KEY, model: 'google/gemma-4-31b-it:free', timeout: 20000 },
  { id: 'pollinations', kind: 'openai', base: 'https://text.pollinations.ai', path: '/openai', key: () => 'none', model: 'openai', timeout: 25000 }
];
const COOLDOWN = 120, DEADLINE = 52000;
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
async function incr(key, ttl) {
  const d = await redis([['INCR', key], ['EXPIRE', key, String(ttl), 'NX']]);
  const c = d && d[0] && d[0].result;
  return typeof c === 'number' ? c : null;
}

export async function complete(messages, maxTokens) {
  const t0 = Date.now(), tried = [];
  const out = { messages, max_tokens: maxTokens || 1024 };
  for (const p of CHAIN) {
    const pkey = p.key();
    if (!pkey) continue;
    const left = DEADLINE - (Date.now() - t0);
    if (left < 4000) { tried.push(p.id + ':skipped'); continue; }
    const cd = await redis([['GET', `zama:gw:down:${p.id}`]]);
    if (cd && cd[0] && cd[0].result) { tried.push(p.id + ':cooldown'); continue; }
    for (let attempt = 0; attempt < 2; attempt++) {
      const rem = DEADLINE - (Date.now() - t0);
      if (rem < 4000) break;
      const ac = new AbortController(), tm = setTimeout(() => ac.abort(), Math.min(p.timeout, rem));
      try {
        const g = await fetch(p.base + (p.path || '/chat/completions'), { method: 'POST', signal: ac.signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pkey}` }, body: JSON.stringify(Object.assign({}, out, { model: p.model })) });
        const gj = await g.json().catch(() => null);
        const choice = gj && gj.choices && gj.choices[0];
        const text = choice && choice.message && typeof choice.message.content === 'string' && choice.message.content.trim();
        if (text) return { ok: true, content: choice.message.content, served_by: p.id, finish_reason: choice.finish_reason || 'stop', usage: gj.usage };
        const em = gj && gj.error && gj.error.message ? String(gj.error.message) : '';
        if (g.status === 413 || /context|too long|maximum.*(length|tokens)|token limit/i.test(em)) return { ok: false, tooLong: true, tried };
        tried.push(p.id + ':' + g.status);
        if ([401, 402, 403, 429].includes(g.status) || g.status >= 500) break;
      } catch (e) { tried.push(p.id + ':' + (e && e.name === 'AbortError' ? 'timeout' : 'neterr')); if (e && e.name === 'AbortError') break; } finally { clearTimeout(tm); }
    }
    await redis([['SET', `zama:gw:down:${p.id}`, '1', 'EX', String(COOLDOWN)]]);
  }
  return { ok: false, tried };
}
export async function status() {
  const out = [];
  for (const p of CHAIN) {
    const cd = await redis([['GET', `zama:gw:down:${p.id}`]]);
    out.push({ id: p.id, configured: !!p.key(), cooldown: !!(cd && cd[0] && cd[0].result) });
  }
  return out;
}
