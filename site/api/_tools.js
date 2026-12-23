// Tools the assistant can run on Mohd's own sites. Read-only. Nothing here changes any site.
export const SITES = {
  library: { name: 'Husaini Library', url: 'https://zama-shia-book-library.vercel.app/' },
  library_edgeone: { name: 'Husaini Library (EdgeOne copy)', url: 'https://zama-shai-book-library.edgeone.app/' },
  restaurant: { name: 'The Spice Table (restaurant)', url: 'https://the-spice-table-theta.vercel.app/' },
  assistant: { name: 'Zama Assistant', url: 'https://zama-assistant.vercel.app/' },
  hub: { name: 'Zama Work Hub', url: 'https://zama-work-hub.vercel.app/' }
};
const HOSTS = new Set(Object.values(SITES).map(s => new URL(s.url).host).concat(['zamacity.vercel.app', 'mohammadzama111.github.io']));
const LIB = { url: 'https://ruwtcyjaqwujtlncpure.supabase.co', key: 'sb_publishable_wdMlDUIT0jzJImPlyexzbQ_kA5eSP49' };
let libTok = null, libTokAt = 0;

async function tf(url, opt, ms) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms || 8000);
  try { return await fetch(url, Object.assign({ signal: ac.signal }, opt)); } finally { clearTimeout(t); }
}
async function libToken(pk) {
  if (libTok && Date.now() - libTokAt < 40 * 60000) return libTok;
  const r = await tf(`${LIB.url}/auth/v1/signup`, { method: 'POST', headers: { apikey: pk, 'content-type': 'application/json' }, body: '{}' });
  const j = await r.json().catch(() => null);
  if (!j || !j.access_token) throw new Error('library_auth');
  libTok = j.access_token; libTokAt = Date.now(); return libTok;
}
export async function library_search({ query }) {
  const pk = process.env.LIBRARY_PUBLISHABLE_KEY || LIB.key;
  const q = String(query || '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().slice(0, 60);
  const tok = await libToken(pk);
  const f = q ? `&or=(title.ilike.*${encodeURIComponent(q)}*,author.ilike.*${encodeURIComponent(q)}*,category.ilike.*${encodeURIComponent(q)}*)` : '';
  const r = await tf(`${LIB.url}/rest/v1/books?select=id,title,author,category,file_type,file_url,downloads&status=eq.approved${f}&order=downloads.desc.nullslast&limit=5`, { headers: { apikey: pk, Authorization: 'Bearer ' + tok } });
  const rows = await r.json().catch(() => null);
  if (!Array.isArray(rows)) return { error: 'library_unreachable' };
  const cnt = await tf(`${LIB.url}/rest/v1/books?select=id&status=eq.approved&limit=1`, { headers: { apikey: pk, Authorization: 'Bearer ' + tok, Prefer: 'count=exact' } }).then(x => x.headers.get('content-range')).catch(() => null);
  return { query: q, total_books_in_library: cnt ? cnt.split('/')[1] : '?', results: rows.map(b => ({ title: b.title, author: b.author, category: b.category, type: b.file_type, download: b.file_url })), site: SITES.library.url, note: rows.length ? '' : 'No matching book found. The library may not have it yet.' };
}
export async function site_scan({ url }) {
  let u; try { u = new URL(/^https?:/.test(url) ? url : 'https://' + url); } catch (e) { return { error: 'bad_url' }; }
  if (!HOSTS.has(u.host)) return { error: 'not_one_of_your_sites', allowed: [...HOSTS] };
  const t0 = Date.now();
  let r, html = '';
  try { r = await tf(u.href, { redirect: 'follow', headers: { 'user-agent': 'ZamaAssistantScan/1' } }, 10000); html = (await r.text()).slice(0, 600000); } catch (e) { return { url: u.href, up: false, error: 'unreachable' }; }
  const ms = Date.now() - t0;
  const g = re => { const m = html.match(re); return m ? m[1].trim().slice(0, 160) : ''; };
  const checks = {
    https: u.protocol === 'https:', status: r.status, load_ms: ms, html_kb: Math.round(html.length / 1024),
    title: g(/<title[^>]*>([^<]*)/i), description: g(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i),
    mobile_viewport: /name=["']viewport["']/i.test(html), canonical: !!g(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']*)/i), lang: g(/<html[^>]+lang=["']([^"']*)/i),
    open_graph: /property=["']og:title["']/i.test(html), manifest: /rel=["']manifest["']/i.test(html), images_without_alt: (html.match(/<img(?![^>]*\balt=)[^>]*>/gi) || []).length
  };
  const extra = {};
  for (const p of ['/robots.txt', '/sitemap.xml']) { try { const x = await tf(u.origin + p, { method: 'GET' }, 5000); extra[p] = x.status; } catch (e) { extra[p] = 'err'; } }
  const issues = [];
  if (!checks.title) issues.push('no page title'); if (!checks.description) issues.push('no meta description (hurts Google search)'); if (!checks.mobile_viewport) issues.push('no mobile viewport');
  if (checks.load_ms > 2500) issues.push('slow first load (' + ms + ' ms)'); if (extra['/robots.txt'] !== 200) issues.push('no robots.txt'); if (extra['/sitemap.xml'] !== 200) issues.push('no sitemap.xml');
  if (checks.images_without_alt) issues.push(checks.images_without_alt + ' images without alt text'); if (!checks.open_graph) issues.push('no social share tags (og:title)');
  const score = Math.max(0, 100 - issues.length * 10 - (checks.status >= 400 ? 40 : 0));
  return { url: u.href, up: r.status < 400, score, checks, files: extra, issues };
}
export async function restaurant_info() {
  const base = SITES.restaurant.url; const out = { site: base };
  try {
    const h = await (await tf(base, {}, 8000)).text();
    out.title = (h.match(/<title[^>]*>([^<]*)/i) || [])[1] || '';
    const js = await (await tf(base + 'app.js', {}, 8000)).text();
    const items = [...js.matchAll(/\{ id: "([^"]+)", name: "([^"]+)", price: (\d+), cat: "([^"]+)"/g)].map(m => ({ name: m[2], price_inr: +m[3], category: m[4] }));
    out.sample_menu = items.slice(0, 30);
    out.note = 'This is the public sample menu in the site code. The owner\'s live menu, orders and reports are behind the owner login and are not read by the assistant.';
  } catch (e) { out.error = 'restaurant_site_unreachable'; }
  return out;
}
const strip = t => String(t || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, ' ').trim();
const realUrl = u => { try { const m = u.match(/uddg=([^&]+)/); return m ? decodeURIComponent(m[1]) : (u.startsWith('//') ? 'https:' + u : u); } catch (e) { return u; } };
async function ddg(q, url) {
  const r = await tf(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36' }, body: 'q=' + encodeURIComponent(q) }, 8000);
  if (!r.ok) throw new Error('ddg ' + r.status);
  const h = await r.text(); const out = [];
  const re = /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
  let m; while ((m = re.exec(h)) && out.length < 6) out.push({ title: strip(m[2]), url: realUrl(m[1]), snippet: strip(m[3]) });
  if (!out.length) throw new Error('ddg empty');
  return out;
}
async function wiki(q) {
  const r = await tf('https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=5&srsearch=' + encodeURIComponent(q), {}, 8000);
  const j = await r.json();
  const out = (j.query && j.query.search || []).map(x => ({ title: x.title, url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(x.title.replace(/ /g, '_')), snippet: strip(x.snippet) }));
  if (!out.length) throw new Error('wiki empty');
  return out;
}
async function bing(q) {
  const r = await tf('https://www.bing.com/search?setlang=en&q=' + encodeURIComponent(q), { headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36', 'accept-language': 'en' } }, 8000);
  if (!r.ok) throw new Error('bing ' + r.status);
  const h = await r.text(); const out = [];
  for (const b of h.split('<li class="b_algo"').slice(1, 8)) {
    const m = b.match(/<a[^>]*href="(https?:[^"]+)"[^>]*>(?:(?!<\/a>)[\s\S])*?<h2[^>]*>([\s\S]*?)<\/h2>/); if (!m) continue;
    let u = m[1].replace(/&amp;/g, '&'); const e = u.match(/[?&]u=a1([^&]+)/); if (e) { try { u = Buffer.from(e[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString(); } catch (x) {} }
    const sn = b.match(/<p[^>]*>([\s\S]*?)<\/p>/);
    if (/^https?:/.test(u)) out.push({ title: strip(m[2]), url: u, snippet: strip(sn ? sn[1] : '') });
    if (out.length >= 6) break;
  }
  if (!out.length) throw new Error('bing empty');
  return out;
}
export async function web_search({ query }) {
  const q = String(query || '').slice(0, 200).trim(); if (!q) return { error: 'no_query' };
  const sources = [['bing', () => bing(q)], ['duckduckgo', () => ddg(q, 'https://html.duckduckgo.com/html/')], ['duckduckgo-lite', () => ddg(q, 'https://lite.duckduckgo.com/lite/')], ['wikipedia', () => wiki(q)]];
  for (const [name, fn] of sources) { try { const all = await fn(); const toks = q.toLowerCase().split(/[^a-z0-9\u0600-\u06ff]+/).filter(w => w.length > 2 && !['the','and','who','what','for','how','today','latest','news'].includes(w)); const results = toks.length ? all.filter(x => toks.some(w => (x.title + ' ' + x.snippet).toLowerCase().includes(w))) : all; if (!results.length) throw new Error('irrelevant'); return { query: q, source: name, results, note: 'Cite the result links in your answer.' }; } catch (e) {} }
  return { query: q, error: 'search_unavailable' };
}
export async function site_health() {
  const { lastCheck, runCheck } = await import('./daily-check.js');
  let l = await lastCheck();
  if (!l || Date.now() - Date.parse(l.at) > 86400000) l = await runCheck();
  return l;
}
export const TOOLS = { library_search, site_scan, restaurant_info, web_search, site_health };
