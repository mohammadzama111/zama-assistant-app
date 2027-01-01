// Real, free, key-less APIs behind the Zama AI gateway. Every tool returns the exact URL it opened,
// the HTTP status, and the data (or a short excerpt), so a caller can check the proof itself instead
// of trusting a claim. No key, no account, no paid tier.
import { web_search as assistantSearch } from './_tools.js';
const UA = { 'user-agent': 'ZamaAI-gateway/1 (+https://zama-assistant.vercel.app)' };

async function hit(url, opts = {}, ms = 9000) {
  const t0 = Date.now();
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, headers: { ...UA, ...(opts.headers || {}) }, signal: ctl.signal, redirect: 'follow' });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { }
    return { url, status: r.status, ok: r.ok, json, text, ms: Date.now() - t0 };
  } catch (e) {
    return { url, status: 0, ok: false, error: String((e && e.message) || e), ms: Date.now() - t0 };
  } finally { clearTimeout(to); }
}

const enc = encodeURIComponent;

/* ---- countriesnow: capital for a country ----
   29 Dec 2026: countriesnow moved this route. POST /countries/capital now answers 301 to
   /countries/capital/q?country=<name> and the redirect target returns nothing useful, so the tool
   was dead. It is a plain GET on the new route now, checked the same day:
   GET /api/v0.1/countries/capital/q?country=India -> 200 {name:India, capital:New Delhi, iso2:IN}. */
async function country({ name }) {
  const q = String(name || '').trim();
  if (!q) return { ok: false, error: 'name_required' };
  const r = await hit(`https://countriesnow.space/api/v0.1/countries/capital/q?country=${enc(q)}`);
  const d = r.json;
  const row = d && d.data;
  if (!r.ok || !d || d.error || !row) return { url: r.url, status: r.status, ok: false, error: 'not_found', text: (r.text || '').slice(0, 200) };
  const capital = row.capital || (Array.isArray(row.capital) ? row.capital[0] : null);
  if (!capital) return { url: r.url, status: r.status, ok: false, error: 'no_capital', text: (r.text || '').slice(0, 200) };
  return { url: r.url, status: r.status, ok: true, data: { country: row.name || q, capital, iso2: row.iso2 || null }, preview: `${row.name || q} ki capital ${capital}` };
}

/* ---- open-meteo: current weather for a place name (geocode first, both free, no key) ---- */
async function weather({ place }) {
  const q = String(place || '').trim();
  if (!q) return { ok: false, error: 'place_required' };
  /* "Akbarpur Uttar Pradesh" is not a place name to the geocoder; try the whole string, then the
     first two words, then the first word, and report which attempt answered. */
  const tries = [q, q.split(/\s+/).slice(0, 2).join(' '), q.split(/\s+/)[0]].filter((v, i, a) => v && a.indexOf(v) === i);
  let g = null, loc = null;
  for (const name of tries) {
    g = await hit(`https://geocoding-api.open-meteo.com/v1/search?name=${enc(name)}&count=1&language=en&format=json`);
    loc = g.json && g.json.results && g.json.results[0];
    if (g.ok && loc) break;
  }
  if (!g || !loc) return { url: g ? g.url : null, status: g ? g.status : 0, ok: false, error: 'place_not_found', text: (g && g.text || '').slice(0, 200) };
  const f = await hit(`https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&timezone=auto`);
  const c = f.json && f.json.current;
  if (!f.ok || !c) return { url: f.url, status: f.status, ok: false, error: 'forecast_failed', text: (f.text || '').slice(0, 200) };
  const w = { 0: 'clear', 1: 'mostly clear', 2: 'partly cloudy', 3: 'cloudy', 45: 'fog', 48: 'fog', 51: 'light drizzle', 53: 'drizzle', 55: 'drizzle', 61: 'light rain', 63: 'rain', 65: 'heavy rain', 71: 'snow', 80: 'showers', 81: 'showers', 82: 'heavy showers', 95: 'thunderstorm', 96: 'thunderstorm', 99: 'thunderstorm' }[c.weather_code] || ('code ' + c.weather_code);
  return {
    url: f.url, status: f.status, ok: true,
    data: { place: [loc.name, loc.admin1, loc.country].filter(Boolean).join(', '), temp_c: c.temperature_2m, humidity: c.relative_humidity_2m, wind_kmh: c.wind_speed_10m, sky: w, local_time: f.json.current.time },
    preview: `${loc.name}: ${c.temperature_2m}°C, ${w}, humidity ${c.relative_humidity_2m}%, wind ${c.wind_speed_10m} km/h`
  };
}

/* ---- alquran.cloud: an ayah with an English translation ---- */
async function quran({ ref }) {
  const r0 = String(ref || '2:255').trim();
  const r = await hit(`https://api.alquran.cloud/v1/ayah/${enc(r0)}/en.asad`);
  const d = r.json && r.json.data;
  if (!r.ok || !d) return { url: r.url, status: r.status, ok: false, error: 'ayah_not_found', text: (r.text || '').slice(0, 200) };
  return {
    url: r.url, status: r.status, ok: true,
    data: { ref: `${d.surah.number}:${d.numberInSurah}`, surah: d.surah.englishName, arabic: d.text, translation: d.translation || d.text, translator: (d.edition && d.edition.englishName) || 'en.asad' },
    preview: `${d.surah.englishName} ${d.surah.number}:${d.numberInSurah} - ${String(d.translation || d.text || '').slice(0, 160)}`
  };
}

/* ---- web_search: reuses the assistant's working source chain (bing -> duckduckgo html -> lite ->
   wikipedia), because DuckDuckGo's no-JS page answers 202 to a plain fetch. The URL reported is the
   one the winning source was asked, so the proof points at something a person can open. ---- */
/* ---- wikipedia: asli data, bina key ----
   30 Dec 2026: DuckDuckGo ka instant-answer endpoint khaali 202 deta hai (koi answer nahi), to us par
   bharosa karna bekaar tha. Wikipedia ka REST summary + search dono free hain aur asli text dete hain.
   Do qadam: pehle seedha summary, na mile to search se sahi title nikaal kar phir summary. */
async function wikiSummary(title, lang) {
  const r = await hit(`https://${lang || 'en'}.wikipedia.org/api/rest_v1/page/summary/${enc(title)}`);
  const d = r.json;
  if (!r.ok || !d || !d.extract) return null;
  return { title: d.title, extract: String(d.extract).slice(0, 900), url: (d.content_urls && d.content_urls.desktop && d.content_urls.desktop.page) || null, status: r.status };
}
async function web_search({ query, lang }) {
  const q = String(query || '').trim().slice(0, 120);
  if (!q) return { ok: false, error: 'query_required' };
  const L = /^[a-z-]{2,7}$/.test(String(lang || '')) ? String(lang) : 'en';
  /* A summary needs the exact title, so try the shapes a place name comes in: "Akbarpur, Ambedkar
     Nagar" is the article "Akbarpur,_Ambedkar_Nagar", and often just "Akbarpur". */
  const titles = [q, q.split(',')[0], q.replace(/\s*\(.*?\)\s*/g, '')].map(t => t.trim()).filter((t, i, a) => t && a.indexOf(t) === i);
  for (const t of titles) {
    const d = await wikiSummary(enc(t).replace(/%20/g, '_'), L);
    if (d) return { ok: true, url: d.url, status: d.status, data: { title: d.title, extract: d.extract }, preview: d.title + ': ' + d.extract.slice(0, 140), source: 'wikipedia' };
  }
  const s = await hit(`https://${L}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${enc(q)}&format=json&srlimit=3`);
  const rows = (s.json && s.json.query && s.json.query.search) || [];
  if (!rows.length) return { ok: false, url: s.url, status: s.status, error: 'no_result', text: (s.text || '').slice(0, 200) };
  const first = await wikiSummary(enc(rows[0].title).replace(/%20/g, '_'), L);
  if (!first) return { ok: false, url: s.url, status: s.status, error: 'summary_failed', titles: rows.map(r => r.title) };
  /* Wikipedia's search will happily answer with something unrelated ("Husaini Library" -> "Alaol").
     A hit only counts when the title shares a word with the question; otherwise the titles are handed
     back so the caller can ask again with an exact name, instead of trusting a wrong page. */
  const words = q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2);
  const titleWords = String(first.title).toLowerCase();
  if (words.length && !words.some(w => titleWords.includes(w))) {
    return { ok: false, url: s.url, status: s.status, error: 'no_close_match', titles: rows.map(r => r.title), text: 'Wikipedia par is naam ka seedha page nahi mila.' };
  }
  return { ok: true, url: first.url, status: first.status, data: { title: first.title, extract: first.extract, also: rows.slice(1).map(r => r.title) }, preview: first.title + ': ' + first.extract.slice(0, 140), source: 'wikipedia' };
}

export const TOOLS = { country, weather, quran, web_search };

export const TOOL_DOC = `Tools you may call (pick ONE per step, at most 3 steps):
{"tool":"weather","args":{"place":"city or district name"}} - current temperature, sky, humidity, wind for a place (open-meteo).
{"tool":"country","args":{"name":"country"}} - capital and ISO code of a country (countriesnow).
{"tool":"quran","args":{"ref":"surah:ayah like 2:255"}} - one Quran ayah with Arabic and English translation (alquran.cloud).
{"tool":"web_search","args":{"query":"short search query"}} - what an encyclopedia says about a topic (Wikipedia, live, no key).
{"tool":"none","args":{}} - when no tool is needed (chat, maths, coding, opinion).`;
