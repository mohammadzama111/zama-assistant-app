import { OAuth2Client } from 'google-auth-library';
import { complete, redis, fallbackNote } from './_chain.js';
import { TOOLS, SITES } from './_tools.js';

const client = new OAuth2Client();
const OWNER_DAY = 300, USER_DAY = 15, USER_MIN = 6;
const SYSTEM = `You are "Zama Assistant", the personal AI assistant of Mohd Zama. Default language: conversational Roman Hindi (Hindi in Latin letters). Support English, Roman Hindi and Urdu and follow an explicit language request until told otherwise. Be honest about limits. Never claim you did something you did not do. Never ask for or repeat passwords, keys or OTPs. You can: help with coding and APK/app building steps, answer study questions, find books in Husaini Library, give details of the restaurant site, scan and analyse Mohd's own websites, and write PDF or document text. Instagram or YouTube posting is drafts only: Mohd approves in the app before anything is posted. For Islamic (Ahkam) questions, answer from the Shia Ithna Ashari viewpoint in simple words, say clearly when scholars differ or when you are not sure, and tell the user to confirm important rulings with their Marja (mujtahid) or his office; never invent hadith or sources. When tool results are given, use only them for facts about the library, restaurant or site scans. For web_search results, answer from the results, mention uncertainty if they disagree, and end with the source links as plain URLs; if the search found nothing, say so and do not invent facts. PRIVACY: never reveal private details of Mohd Zama or his family (home address or location, parents' or relatives' names, phone, email, accounts, keys); if asked, say you keep personal details private. Do not put such details into search queries.`;
const ROUTER = `Pick at most one tool for the user's last message. Reply with ONLY compact JSON, no other text.
Tools: {"tool":"site_health","args":{}} for whether Mohd's websites are up or down (daily health check report); "tool":"library_search","args":{"query":"book title, author or topic"}} for finding or getting a book; {"tool":"site_scan","args":{"url":"one of: ${Object.values(SITES).map(s => s.url).join(' ')}"}} for scanning/analysing/checking one of Mohd's websites (scan the one named; library=Husaini Library, restaurant, hub, assistant); {"tool":"restaurant_info","args":{}} for restaurant menu or details; {"tool":"web_search","args":{"query":"short search query"}} for ANY factual question about a person, place, company, event, news, price, product, or anything you may not know for sure or that may have changed (default to this when unsure), and whenever the user says search/google; {"tool":"none","args":{}} only for casual chat, coding, maths, study help, Islamic rulings/ahkam, and PDF text (chat, coding, study, Islamic questions, PDF text).`;

function parseRoute(t) {
  try { const m = String(t).match(/\{[\s\S]*\}/); const j = JSON.parse(m[0]); if (j && typeof j.tool === 'string') return j; } catch (e) {}
  return { tool: 'none', args: {} };
}
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  try {
    const { idToken, messages, skill } = req.body || {};
    if (!idToken || !Array.isArray(messages) || !messages.length) return res.status(400).json({ error: 'bad_request' });
    const ticket = await client.verifyIdToken({ idToken, audience: process.env.GOOGLE_CLIENT_ID }).catch(() => null);
    const p = ticket && ticket.getPayload();
    if (!p || p.email_verified !== true || !p.sub) return res.status(401).json({ error: 'unauthorized' });
    const owner = !!process.env.ALLOWED_EMAIL && p.email === process.env.ALLOWED_EMAIL;
    const day = new Date().toISOString().slice(0, 10);
    const r = await redis([['INCR', `zama:agent:min:${p.sub}:${Math.floor(Date.now() / 60000)}`], ['EXPIRE', `zama:agent:min:${p.sub}:${Math.floor(Date.now() / 60000)}`, '120', 'NX'], ['INCR', `zama:agent:day:${p.sub}:${day}`], ['EXPIRE', `zama:agent:day:${p.sub}:${day}`, '90000', 'NX']]);
    if (!r) return res.status(503).json({ error: 'limiter_unavailable' });
    if (r[0].result > USER_MIN) return res.status(429).json({ error: 'rate_limited', perMinute: USER_MIN });
    if (r[2].result > (owner ? OWNER_DAY : USER_DAY)) return res.status(429).json({ error: 'rate_limited', daily: owner ? OWNER_DAY : USER_DAY });
    const hist = messages.slice(-8).map(m => ({ role: m && m.role === 'assistant' ? 'assistant' : 'user', content: String(m && (m.text || m.content) || '').slice(0, 4000) }));
    const last = hist[hist.length - 1].content;
    // 1) plan and run up to 3 tool steps (each step sees earlier results), then answer
    const steps = [];
    let toolResult = null, used = null;
    const t0 = Date.now();
    for (let i = 0; i < 3 && Date.now() - t0 < 30000; i++) {
      const ctx = steps.length ? `\n\nSteps already done (results summarised): ${JSON.stringify(steps.map(s => ({ tool: s.tool, args: s.args, result: JSON.stringify(s.result).slice(0, 700) })))}\nIf these are enough to answer the user's request fully, reply {"tool":"none"}. Do not repeat a step with the same arguments.` : '';
      const rr = await complete([{ role: 'system', content: ROUTER + ctx }, { role: 'user', content: last }], 120, { budget: 12000 });
      const route = rr.ok ? parseRoute(rr.content) : { tool: 'none', args: {} };
      if (!TOOLS[route.tool]) break;
      if (steps.some(s => s.tool === route.tool && JSON.stringify(s.args) === JSON.stringify(route.args || {}))) break;
      let result;
      try { result = await TOOLS[route.tool](route.args || {}); } catch (e) { result = { error: 'tool_failed' }; }
      steps.push({ tool: route.tool, args: route.args || {}, result });
      used = route.tool; toolResult = result;
    }
    if (steps.length > 1) { toolResult = steps.map(s => ({ step: s.tool, args: s.args, result: s.result })); used = steps.map(s => s.tool).join('+'); }
    // 2) answer
    const sys = SYSTEM + (toolResult ? `\n\nTOOL RESULT (${used}), real data, use it, show download links as plain URLs; for web_search results answer from them and cite the source links as plain URLs:\n${JSON.stringify(toolResult).slice(0, 5000)}` : '');
    let sysFinal = sys;
    if (skill && typeof skill.text === 'string' && skill.text.trim()) {
      const sn = String(skill.name || 'skill').slice(0, 60).replace(/[^\w \-().]/g, '');
      sysFinal += `\n\nUser-selected skill "${sn}". Follow these instructions for this task: ${skill.text.slice(0, 3000)}`;
    }
    const a = await complete([{ role: 'system', content: sysFinal }].concat(hist), 2048, { budget: 36000 });
    if (a.tooLong) return res.status(413).json({ error: 'context_too_long' });
    if (a.badRequest) return res.status(400).json({ error: 'bad_request' });
    if (!a.ok) return res.status(502).json({ error: 'ai_unavailable', busy: true, retry: true, tried: a.tried });
    return res.status(200).json({ reply: a.content, tool: used, steps: steps.map(s => s.tool), tool_data: toolResult && used === 'site_scan' ? toolResult : undefined, model: a.served_by, model_name: a.served_name, fallback: fallbackNote(a.fell_back), truncated: a.finish_reason === 'length' });
  } catch (e) { return res.status(500).json({ error: 'server_error' }); }
}
