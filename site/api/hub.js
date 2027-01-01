// api/hub.js - ek hi jagah se saare assistant.
//
// Page ek hi box dikhata hai; kaam kaun karega, ye yahan tay hota hai - user ko yaad nahi rakhna padta.
// Abhi do asli raaste hain:
//   zama   -> hamara gateway chain (local math pehle, phir free models)
//   jarvis -> Jarvis ka /api/ask (uska apna tool set)
//   ultron -> ultron serve ka OpenAI-compatible endpoint, jab wo host ho jaye (ULTRON_URL)
// Jawab ke saath served_by hamesha jaata hai, taaki pata rahe kis ne diya - chhupaya nahi jaata.
import { complete } from './_chain.js';
import { localFirstAnswer } from './gateway.js';

const LIMIT = 20, WINDOW = 60 * 60 * 1000;
const seen = new Map();

function limited(ip) {
  const now = Date.now();
  const hits = (seen.get(ip) || []).filter(t => now - t < WINDOW);
  if (hits.length >= LIMIT) { seen.set(ip, hits); return true; }
  hits.push(now);
  seen.set(ip, hits);
  return false;
}

async function askZama(q) {
  const messages = [{ role: 'user', content: q }];
  const loc = localFirstAnswer(messages);
  if (loc && loc.answer) return { ok: true, answer: loc.answer, served_by: 'local-' + loc.kind, served_name: loc.source };
  const r = await complete(messages, 900, { budget: 30000 });
  if (!r || !r.ok) return { ok: false, error: 'all_models_busy' };
  return { ok: true, answer: r.content, served_by: r.served_by, served_name: r.served_name, fell_back: r.fell_back || [] };
}

async function askJarvis(q) {
  const url = (process.env.JARVIS_ASK_URL || '').trim();
  const tok = (process.env.JARVIS_ASK_TOKEN || '').trim();
  if (!url || !tok) return { ok: false, error: 'not_configured' };
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 30000);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-zama-token': tok }, body: JSON.stringify({ q }), signal: ctl.signal });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) return { ok: false, error: 'jarvis_' + r.status };
    const answer = j.answer || j.reply || (j.say && j.say.text) || null;
    if (!answer) return { ok: false, error: 'jarvis_no_answer' };
    return { ok: true, answer: String(answer), served_by: j.served_by || j.model || 'jarvis', served_name: j.served_name || 'Jarvis' };
  } catch (e) {
    return { ok: false, error: 'jarvis_unreachable' };
  } finally { clearTimeout(t); }
}

async function askUltron(q) {
  const url = (process.env.ULTRON_URL || '').trim();
  if (!url) return { ok: false, error: 'not_configured' };
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 40000);
  try {
    const r = await fetch(url.replace(/\/$/, '') + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(process.env.ULTRON_KEY ? { authorization: 'Bearer ' + process.env.ULTRON_KEY } : {}) },
      body: JSON.stringify({ model: 'openai', messages: [{ role: 'user', content: q }] }),
      signal: ctl.signal,
    });
    const j = await r.json().catch(() => null);
    const answer = j && j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message.content : null;
    if (!r.ok || !answer) return { ok: false, error: 'ultron_' + r.status };
    // ultron ka model hamara gateway hi hai, is liye dono naam dikhte hain
    return { ok: true, answer: String(answer), served_by: 'ultron → ' + (process.env.ULTRON_BRAIN || 'zama-gateway'), served_name: 'Ultron' };
  } catch (e) {
    return { ok: false, error: 'ultron_unreachable' };
  } finally { clearTimeout(t); }
}

export const ASSISTANTS = { zama: askZama, jarvis: askJarvis, ultron: askUltron };

export default async function handler(req, res) {
  if (req.method === 'GET') {
    // which tiles are real right now - the page asks this instead of guessing
    const live = { zama: true, jarvis: !!(process.env.JARVIS_ASK_URL && process.env.JARVIS_ASK_TOKEN), ultron: !!process.env.ULTRON_URL };
    return res.status(200).json({ ok: true, live });
  }
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method' });
  const ip = String((req.headers['x-forwarded-for'] || '').split(',')[0] || 'unknown').trim();
  if (limited(ip)) return res.status(429).json({ ok: false, error: 'too_many', reply: 'Thoda ruk kar poochho.' });
  const body = req.body || {};
  const q = String(body.q || '').slice(0, 2000).trim();
  if (!q) return res.status(400).json({ ok: false, error: 'empty' });
  const who = Object.prototype.hasOwnProperty.call(ASSISTANTS, body.who) ? body.who : 'zama';
  try {
    const out = await ASSISTANTS[who](q);
    return res.status(200).json({ ok: !!out.ok, who, ...out });
  } catch (e) {
    return res.status(200).json({ ok: false, who, error: 'failed' });
  }
}
