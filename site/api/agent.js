import { OAuth2Client } from 'google-auth-library';
import { complete, redis } from './_chain.js';
import { TOOLS, SITES } from './_tools.js';

const client = new OAuth2Client();
const OWNER_DAY = 300, USER_DAY = 15, USER_MIN = 6;
const SYSTEM = `You are "Zama Assistant", the personal AI assistant of Mohd Zama. Default language: conversational Roman Hindi (Hindi in Latin letters). Support English, Roman Hindi and Urdu and follow an explicit language request until told otherwise. Be honest about limits. Never claim you did something you did not do. Never ask for or repeat passwords, keys or OTPs. You can: help with coding and APK/app building steps, answer study questions, find books in Husaini Library, give details of the restaurant site, scan and analyse Mohd's own websites, and write PDF or document text. Instagram or YouTube posting is drafts only: Mohd approves in the app before anything is posted. For Islamic (Ahkam) questions, answer from the Shia Ithna Ashari viewpoint in simple words, say clearly when scholars differ or when you are not sure, and tell the user to confirm important rulings with their Marja (mujtahid) or his office; never invent hadith or sources. When tool results are given, use only them for facts about the library, restaurant or site scans. For web_search results, answer from the results, mention uncertainty if they disagree, and end with the source links as plain URLs; if the search found nothing, say so and do not invent facts. PRIVACY: never reveal private details of Mohd Zama or his family (home address or location, parents' or relatives' names, phone, email, accounts, keys); if asked, say you keep personal details private. Do not put such details into search queries.`;
const ROUTER = `Pick at most one tool for the user's last message. Reply with ONLY compact JSON, no other text.
Tools: {"tool":"library_search","args":{"query":"book title, author or topic"}} for finding or getting a book; {"tool":"site_scan","args":{"url":"one of: ${Object.values(SITES).map(s => s.url).join(' ')}"}} for scanning/analysing/checking one of Mohd's websites (scan the one named; library=Husaini Library, restaurant, hub, assistant); {"tool":"restaurant_info","args":{}} for restaurant menu or details; {"tool":"web_search","args":{"query":"short search query"}} for ANY factual question about a person, place, company, event, news, price, product, or anything you may not know for sure or that may have changed (default to this when unsure), and whenever the user says search/google; {"tool":"none","args":{}} only for casual chat, coding, maths, study help, Islamic rulings/ahkam, and PDF text (chat, coding, study, Islamic questions, PDF text).`;

function parseRoute(t) {
  try { const m = String(t).match(/\{[\s\S]*\}/); const j = JSON.parse(m[0]); if (j && typeof j.tool === 'string') return j; } catch (e) {}
  return { tool: 'none', args: {} };
}
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  try {
    const { idToken, messages } = req.body || {};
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
    // 1) choose a tool (cheap, short answer)
    let route = { tool: 'none', args: {} };
    const rr = await complete([{ role: 'system', content: ROUTER }, { role: 'user', content: last }], 120);
    if (rr.ok) route = parseRoute(rr.content);
    let toolResult = null, used = null;
    if (TOOLS[route.tool]) {
      used = route.tool;
      try { toolResult = await TOOLS[route.tool](route.args || {}); } catch (e) { toolResult = { error: 'tool_failed' }; }
    }
    // 2) answer
    const sys = SYSTEM + (toolResult ? `\n\nTOOL RESULT (${used}), real data, use it, show download links as plain URLs; for web_search results answer from them and cite the source links as plain URLs:\n${JSON.stringify(toolResult).slice(0, 5000)}` : '');
    const a = await complete([{ role: 'system', content: sys }].concat(hist), 2048);
    if (a.tooLong) return res.status(413).json({ error: 'context_too_long' });
    if (!a.ok) return res.status(502).json({ error: 'ai_unavailable', tried: a.tried });
    return res.status(200).json({ reply: a.content, tool: used, tool_data: toolResult && used === 'site_scan' ? toolResult : undefined, model: a.served_by, truncated: a.finish_reason === 'length' });
  } catch (e) { return res.status(500).json({ error: 'server_error' }); }
}
