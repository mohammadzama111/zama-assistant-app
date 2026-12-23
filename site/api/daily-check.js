import { redis } from './_chain.js';
import { SITES } from './_tools.js';
export async function runCheck() {
  const out = [];
  for (const s of Object.values(SITES)) {
    const t = Date.now();
    try {
      const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 8000);
      const r = await fetch(s.url, { signal: ac.signal, redirect: 'follow' }); clearTimeout(tm);
      out.push({ name: s.name, url: s.url, ok: r.ok, status: r.status, ms: Date.now() - t });
    } catch (e) { out.push({ name: s.name, url: s.url, ok: false, status: 0, ms: Date.now() - t }); }
  }
  const rep = { at: new Date().toISOString(), sites: out };
  await redis([['SET', 'zama:daily:last', JSON.stringify(rep)]]);
  return rep;
}
export async function lastCheck() {
  const d = await redis([['GET', 'zama:daily:last']]);
  try { return JSON.parse(d[0].result); } catch (e) { return null; }
}
export default async function handler(req, res) {
  const cron = /vercel-cron/i.test(req.headers['user-agent'] || '');
  const ok = !process.env.CRON_SECRET || req.headers.authorization === `Bearer ${process.env.CRON_SECRET}`;
  if (cron && ok) return res.status(200).json(await runCheck());
  const l = await lastCheck();
  return res.status(200).json(l || { at: null, sites: [] });
}
