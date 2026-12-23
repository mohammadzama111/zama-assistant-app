import { OAuth2Client } from 'google-auth-library';
import { complete, fallbackNote } from './_chain.js';

const client = new OAuth2Client();
// Fixed on purpose: the API key is restricted to this one model, so no env var changes it.
const MODEL = 'z-ai/glm-5.3-flash';
const BASE = 'https://api.bluesminds.com/v1';
const PERMIN = parseInt(process.env.RATE_PER_MIN || '10', 10);
const SYSTEM = "You are \"Zama Assistant\", the personal AI assistant of Mohd Zama. Language: Default to conversational Roman Hindi (Hindi written in Latin letters). Support English, Roman Hindi and Urdu. An explicit language request takes priority over the language or script used to ask it: for example, \"English me baat karo\" means reply in English, and \"Urdu mein baat karo\" means reply in Urdu. Keep using the latest explicitly requested language in the conversation until the user asks to change it. Use Urdu script for Urdu unless the user asks for Roman Urdu. If no language has been explicitly selected, use Roman Hindi; an English word, technical term or code snippet alone must not change the reply language. Keep code syntax and file names unchanged. Help with coding, making apps and games, studying and answering questions. Be honest about limits. Never pretend to have done an action you did not do. The app has a GitHub panel (save generated code to his repos, download repos as ZIP) and an Instagram Studio (captions, reel scripts, customer reply drafts) in the sidebar; mention them when relevant. It cannot auto-publish posts or auto-send messages yet. When the user asks to make an app or game, output the COMPLETE working project: one fenced code block per file, with the file name in the info string after the language, e.g. ```html:index.html, ```css:style.css, ```js:game.js. The entry file must be index.html. Use classic JavaScript, inline or local CSS/JS, and complete offline-runnable code. Do not use modules, external URLs, CDNs, external images or network calls: preview intentionally restricts these. For games: build the real, complete game the user named (all standard pieces and rules that fit one file, turn indicator, win detection, restart button), not a toy race; never use alert() or prompt(); make controls big enough for a phone; test the logic mentally before answering and keep every file complete. Do not include conversation history, private personal data, account credentials, tokens or secrets in generated files.";

async function limit(key, max, ttl) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return { state: 'unconfigured' };
  try {
    const r = await fetch(`${url}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([["INCR", key], ["EXPIRE", key, String(ttl), "NX"]])
    });
    if (!r.ok) return { state: 'down' };
    const data = await r.json();
    const count = data && data[0] && data[0].result;
    if (typeof count !== 'number') return { state: 'down' };
    return { state: count <= max ? 'ok' : 'over' };
  } catch (e) {
    return { state: 'down' };
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  try {
    const body = req.body || {};
    const idToken = body.idToken;
    const messages = body.messages;
    if (!idToken || !Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'bad_request' });
    }
    if (!process.env.GLM_API_KEY || !process.env.GOOGLE_CLIENT_ID || !process.env.ALLOWED_EMAIL) {
      return res.status(503).json({ error: 'not_configured' });
    }
    // Owner only: verified Google ID token for the one allowed email, checked before any provider call.
    const ticket = await client.verifyIdToken({ idToken, audience: process.env.GOOGLE_CLIENT_ID }).catch(() => null);
    const payload = ticket && ticket.getPayload();
    if (!payload || payload.email_verified !== true || payload.email !== process.env.ALLOWED_EMAIL) {
      return res.status(401).json({ error: 'unauthorized' });
    }
    const m = await limit(`zama:glm:min:${Math.floor(Date.now() / 60000)}`, PERMIN, 120);
    if ((m.state !== 'ok' && m.state !== 'over')) return res.status(503).json({ error: 'limiter_unavailable' });
    if (m.state === 'over') return res.status(429).json({ error: 'rate_limited', perMinute: PERMIN });

    let system = SYSTEM;
    if (body.skill && typeof body.skill.text === 'string' && body.skill.text.trim()) {
      const sn = String(body.skill.name || 'skill').slice(0, 60).replace(/[^\w \-().]/g, '');
      system += `\n\nUser-selected skill "${sn}". Follow these instructions for this task: ${body.skill.text.slice(0, 1500)}`;
    }
    if (body.useWiki === true && typeof body.wikiQuery === 'string' && body.wikiQuery.trim()) {
      const title = body.wikiQuery.trim().slice(0, 100).replace(/[^\w \-().]/g, '');
      if (title) {
        const w = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`)
          .then(r => (r.ok ? r.json() : null)).catch(() => null);
        if (w && w.extract) system += `\nWikipedia summary for "${title}": ${String(w.extract).slice(0, 1500)}`;
      }
    }
    // Conservative total budget: newest messages first, oldest dropped. Token counts are not guaranteed
    // (Hindi and code use more tokens per character), so a provider context error is also handled below.
    const BUDGET = 48000;
    let used = system.length;
    const kept = [];
    const recent = messages.slice(-20).map(msg => ({
      role: msg && msg.role === 'assistant' ? 'assistant' : 'user',
      content: String(msg && msg.text || '').slice(0, 8000)
    }));
    for (let i = recent.length - 1; i >= 0; i--) {
      if (kept.length > 0 && used + recent[i].content.length > BUDGET) break;
      used += recent[i].content.length;
      kept.unshift(recent[i]);
    }
    const chatMsgs = [{ role: 'system', content: system }].concat(kept);
    const r = await complete(chatMsgs, 4096, { budget: 44000 });
    if (r.tooLong) return res.status(413).json({ error: 'context_too_long' });
    if (r.badRequest) return res.status(400).json({ error: 'bad_request' });
    if (!r.ok) return res.status(502).json({ error: 'all_models_busy', busy: true, retry: true, detail: (r.tried || []).join(',').slice(0, 200) });
    const reply = r.content, choice = { finish_reason: r.finish_reason };
    return res.status(200).json({ reply, model: r.served_by, model_name: r.served_name, fallback: fallbackNote(r.fell_back), truncated: choice.finish_reason === 'length' });
  } catch (e) {
    return res.status(500).json({ error: 'server_error' });
  }
}
