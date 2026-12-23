// Owner-only, read-only Google connection (Calendar events + YouTube channel stats).
// Scopes: calendar.readonly and youtube.readonly only. The refresh token is kept in Redis, never sent to the browser.
import { OAuth2Client } from 'google-auth-library';
import { redis } from './_chain.js';
const idc = new OAuth2Client();
const REDIRECT = 'https://zama-assistant.vercel.app/api/google/callback';
const SCOPES = 'https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/youtube.readonly';
const KEY = 'gconn:refresh';
const page = (res, t, m) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.status(200).send(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><body style="font-family:system-ui;padding:32px;text-align:center"><h2>${t}</h2><p>${m}</p><p><a href="/">Back to Zama Assistant</a></p>`); };
async function owner(idToken) {
  if (!idToken) return false;
  const t = await idc.verifyIdToken({ idToken, audience: process.env.GOOGLE_CLIENT_ID }).catch(() => null);
  const p = t && t.getPayload();
  return !!(p && p.email_verified === true && process.env.ALLOWED_EMAIL && p.email === process.env.ALLOWED_EMAIL);
}
async function tokenReq(params) {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: process.env.GCAL_CLIENT_ID, client_secret: process.env.GCAL_CLIENT_SECRET, ...params }) });
  return { ok: r.ok, j: await r.json().catch(() => ({})) };
}
export default async function handler(req, res) {
  const a = String(req.query.a || '');
  if (!process.env.GCAL_CLIENT_ID || !process.env.GCAL_CLIENT_SECRET) return res.status(503).json({ error: 'not_configured' });
  if (a === 'callback') {
    const { code, state, error } = req.query;
    if (error) return page(res, 'Not connected', 'Google did not allow the connection. Nothing was saved.');
    const st = await redis([['GET', 'gconn:state:' + String(state || '')], ['DEL', 'gconn:state:' + String(state || '')]]);
    if (!code || !st || st[0].result !== '1') return page(res, 'Link expired', 'Start again from Zama Assistant.');
    const t = await tokenReq({ code: String(code), grant_type: 'authorization_code', redirect_uri: REDIRECT });
    if (!t.ok || !t.j.refresh_token) return page(res, 'Not connected', 'Google did not return a lasting permission. Start again.');
    await redis([['SET', KEY, t.j.refresh_token]]);
    return page(res, 'Google connected', 'Calendar and YouTube stats are connected, read-only. You can close this tab.');
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  const body = req.body || {};
  if (!(await owner(body.idToken))) return res.status(401).json({ error: 'owner_only' });
  if (a === 'start') {
    const state = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
    await redis([['SET', 'gconn:state:' + state, '1', 'EX', '600']]);
    const q = new URLSearchParams({ client_id: process.env.GCAL_CLIENT_ID, redirect_uri: REDIRECT, response_type: 'code', scope: SCOPES, access_type: 'offline', prompt: 'consent', login_hint: 'mohammadzama922009@gmail.com', state });
    return res.json({ url: 'https://accounts.google.com/o/oauth2/v2/auth?' + q });
  }
  if (a === 'status') { const r = await redis([['EXISTS', KEY]]); return res.json({ connected: !!(r && r[0].result === 1) }); }
  if (a === 'disconnect') { await redis([['DEL', KEY]]); return res.json({ ok: true }); }
  if (a === 'data') {
    const rr = await redis([['GET', KEY]]); const refresh = rr && rr[0].result;
    if (!refresh) return res.status(409).json({ error: 'not_connected' });
    const t = await tokenReq({ refresh_token: refresh, grant_type: 'refresh_token' });
    if (!t.ok) { if (t.j.error === 'invalid_grant') await redis([['DEL', KEY]]); return res.status(409).json({ error: 'reconnect_needed' }); }
    const H = { Authorization: 'Bearer ' + t.j.access_token };
    if (body.what === 'calendar') {
      const now = new Date(), end = new Date(now.getTime() + 7 * 864e5);
      const r = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events?' + new URLSearchParams({ timeMin: now.toISOString(), timeMax: end.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '15' }), { headers: H });
      const j = await r.json(); if (!r.ok) return res.status(502).json({ error: 'calendar_failed' });
      return res.json({ events: (j.items || []).map(e => ({ title: e.summary || '(no title)', start: (e.start || {}).dateTime || (e.start || {}).date, end: (e.end || {}).dateTime || (e.end || {}).date })) });
    }
    if (body.what === 'youtube') {
      const r = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true', { headers: H });
      const j = await r.json(); if (!r.ok) return res.status(502).json({ error: 'youtube_failed' });
      return res.json({ channels: (j.items || []).map(c => ({ title: c.snippet.title, subs: c.statistics.subscriberCount, views: c.statistics.viewCount, videos: c.statistics.videoCount })) });
    }
  }
  return res.status(400).json({ error: 'bad_request' });
}
