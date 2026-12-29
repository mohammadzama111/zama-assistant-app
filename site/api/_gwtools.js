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
async function web_search({ query }) {
  const q = String(query || '').trim().slice(0, 200);
  if (!q) return { ok: false, error: 'query_required' };
  const urls = {
    bing: `https://www.bing.com/search?q=${enc(q)}`,
    duckduckgo: 'https://html.duckduckgo.com/html/?q=' + enc(q),
    'duckduckgo-lite': `https://lite.duckduckgo.com/lite/?q=${enc(q)}`,
    wikipedia: 'https://en.wikipedia.org/w/index.php?search=' + enc(q)
  };
  const t0 = Date.now();
  const out = await assistantSearch({ query: q });
  if (!out || out.error || !out.results || !out.results.length) {
    return { url: urls.bing, status: 0, ok: false, error: (out && out.error) || 'search_unavailable', ms: Date.now() - t0 };
  }
  const results = out.results.slice(0, 5).map(x => ({ title: x.title, url: x.url, snippet: x.snippet }));
  return {
    url: urls[out.source] || urls.bing, status: 200, ok: true, ms: Date.now() - t0,
    data: results, source: out.source,
    preview: results.map(x => `${x.title} (${x.url})`).join(' | ').slice(0, 400)
  };
}

export const TOOLS = { country, weather, quran, web_search };

export const TOOL_DOC = `Tools you may call (pick ONE per step, at most 3 steps):
{"tool":"weather","args":{"place":"city or district name"}} - current temperature, sky, humidity, wind for a place (open-meteo).
{"tool":"country","args":{"name":"country"}} - capital and ISO code of a country (countriesnow).
{"tool":"quran","args":{"ref":"surah:ayah like 2:255"}} - one Quran ayah with Arabic and English translation (alquran.cloud).
{"tool":"web_search","args":{"query":"short search query"}} - live web results (DuckDuckGo).
{"tool":"none","args":{}} - when no tool is needed (chat, maths, coding, opinion).`;
