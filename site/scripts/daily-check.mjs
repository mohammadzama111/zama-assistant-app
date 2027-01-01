// Roz ka asli kaam: Husaini Library zinda hai ya nahi.
// Site ke page kholta hai, Supabase se teen random approved kitabein uthata hai, aur unki file
// (PDF) sach me khulti hai ya nahi dekhta hai - kyunki "site 200" ka matlab ye nahi ki kitab khulti hai.
// Kuch toota to script fail hoti hai (workflow fail = report), aur poori list summary me likhi jaati hai.
const LIB = 'https://ruwtcyjaqwujtlncpure.supabase.co';
const KEY = process.env.LIBRARY_PUBLISHABLE_KEY || 'sb_publishable_wdMlDUIT0jzJImPlyexzbQ_kA5eSP49';
const SITE = process.env.LIBRARY_SITE || 'https://zama-shia-book-library.vercel.app';
const UA = { 'user-agent': 'zama-daily-check/1' };

async function get(url, opt = {}) {
  const t0 = Date.now();
  /* ms/read are ours, not fetch's: passing them through made fetch reject the request itself. */
  const { ms, read, ...init } = opt;
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), ms || 20000);
  try {
    const r = await fetch(url, { ...init, headers: { ...UA, ...(init.headers || {}) }, signal: ctl.signal, redirect: 'follow' });
    const text = read ? await r.text() : '';
    return { url, status: r.status, ok: r.ok, ms: Date.now() - t0, bytes: text.length, text, type: r.headers.get('content-type') || '' };
  } catch (e) {
    return { url, status: 0, ok: false, ms: Date.now() - t0, error: String((e && e.message) || e).slice(0, 120) };
  } finally { clearTimeout(to); }
}

async function token() {
  const r = await fetch(`${LIB}/auth/v1/signup`, { method: 'POST', headers: { apikey: KEY, 'content-type': 'application/json' }, body: '{}' });
  const j = await r.json().catch(() => null);
  if (!j || !j.access_token) throw new Error('library auth failed: ' + r.status);
  return j.access_token;
}

const out = { at: new Date().toISOString(), site: [], books: [], ok: true };

/* Home page, aur usme se do asli kitab ke page - jo link site khud deti hai, wahi check hota hai. */
const home = await get(SITE + '/', { read: true });
out.site.push({ path: '/', status: home.status, ms: home.ms, kb: Math.round(home.bytes / 1024), ok: home.ok && home.bytes > 500 });
if (!(home.ok && home.bytes > 500)) out.ok = false;
const bookLinks = [...String(home.text || '').matchAll(/href="(\/b\/[a-z0-9_.-]+\.html)"/gi)].map(m => m[1]).slice(0, 2);
for (const p of bookLinks) {
  const r = await get(SITE + p, { read: true });
  out.site.push({ path: p, status: r.status, ms: r.ms, kb: Math.round(r.bytes / 1024), ok: r.ok && r.bytes > 500 });
  if (!(r.ok && r.bytes > 500)) out.ok = false;
}

try {
  const tok = await token();
  const h = { apikey: KEY, Authorization: 'Bearer ' + tok };
  /* A page of approved books, then three picked here - the REST API's random() order is not
     available, and asking for it returned an error object instead of rows. */
  const r = await fetch(`${LIB}/rest/v1/books?select=id,title,file_url,file_type&status=eq.approved&limit=40`, { headers: h });
  const all = await r.json().catch(() => null);
  if (!Array.isArray(all) || !all.length) {
    out.ok = false;
    out.books.push({ error: 'no approved books: ' + (Array.isArray(all) ? 'empty' : JSON.stringify(all).slice(0, 120)) });
  }
  const rows = Array.isArray(all) ? all.sort(() => Math.random() - 0.5).slice(0, 3) : [];
  for (const b of rows) {
    // a PDF is opened with a one-byte range request: cheap, and it proves the file is really there
    const f = b.file_url ? await get(b.file_url, { headers: { range: 'bytes=0-1023' }, ms: 25000 }) : { status: 0, ok: false, error: 'no file_url' };
    const good = f.status === 200 || f.status === 206;
    out.books.push({ id: b.id, title: String(b.title || '').slice(0, 60), type: b.file_type, status: f.status, ok: good, ms: f.ms, error: f.error });
    if (!good) out.ok = false;
  }
} catch (e) {
  out.ok = false;
  out.books.push({ error: String((e && e.message) || e).slice(0, 160) });
}

const lines = [];
lines.push('## Husaini Library daily check — ' + out.at);
lines.push('');
lines.push('| page | status | ms | KB | ok |');
lines.push('|---|---|---|---|---|');
for (const s of out.site) lines.push(`| ${s.path} | ${s.status} | ${s.ms} | ${s.kb ?? ''} | ${s.ok ? 'yes' : 'NO'} |`);
lines.push('');
lines.push('| book | type | file status | ms | ok |');
lines.push('|---|---|---|---|---|');
for (const b of out.books) lines.push(`| ${(b.title || b.error || '').replace(/\|/g, '/')} | ${b.type || ''} | ${b.status ?? ''} | ${b.ms ?? ''} | ${b.ok ? 'yes' : 'NO'} |`);
lines.push('');
lines.push(out.ok ? '**Sab theek.**' : '**Kuch toota hai — upar NO wali row dekho.**');
const summary = lines.join('\n');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) {
  const fs = await import('node:fs');
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
}
process.exit(out.ok ? 0 : 1);
