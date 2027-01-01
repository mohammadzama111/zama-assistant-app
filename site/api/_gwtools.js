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

/* ---- hadith: Urdu + English, static JSON on the jsDelivr CDN (fawazahmed0/hadith-api) ----
   Koi live API nahi, koi key nahi, koi rate limit nahi: ek file, ek hadith. Isi liye ye bharosemand
   hai - jo file aaj mili, wahi kal milegi. Sirf wahi collection chalti hain jo list me hain. */
const HADITH_BOOKS = ['bukhari', 'muslim', 'abudawud', 'ibnmajah', 'malik', 'tirmidhi', 'nasai'];
async function hadith({ collection, number }) {
  const c = String(collection || 'bukhari').toLowerCase().replace(/[^a-z]/g, '');
  if (!HADITH_BOOKS.includes(c)) return { ok: false, error: 'unknown_collection', allowed: HADITH_BOOKS };
  const n = parseInt(number, 10);
  if (!Number.isFinite(n) || n < 1 || n > 9000) return { ok: false, error: 'number_required' };
  const base = 'https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions';
  const ur = await hit(`${base}/urd-${c}/${n}.json`);
  const en = await hit(`${base}/eng-${c}/${n}.json`);
  const urdu = ur.json && ur.json.hadiths && ur.json.hadiths[0];
  const eng = en.json && en.json.hadiths && en.json.hadiths[0];
  if (!ur.ok && !en.ok) return { url: ur.url, status: ur.status, ok: false, error: 'not_found' };
  const name = (ur.json && ur.json.metadata && ur.json.metadata.name) || (en.json && en.json.metadata && en.json.metadata.name) || c;
  return {
    url: ur.url, status: ur.status, ok: true,
    data: { collection: name, number: n, urdu: urdu ? String(urdu.text).slice(0, 1200) : null, english: eng ? String(eng.text).slice(0, 1200) : null },
    preview: name + ' ' + n + ': ' + String((urdu && urdu.text) || (eng && eng.text) || '').slice(0, 120)
  };
}

/* ---- urdu word: Wiktionary (MediaWiki API, free, no key) ----
   Hadith jitna ameer nahi, par asli Urdu lughat ka data deta hai - aur khaali jawab nahi. */
async function urdu_word({ word }) {
  const w = String(word || '').trim().slice(0, 40);
  if (!w) return { ok: false, error: 'word_required' };
  const r = await hit(`https://ur.wiktionary.org/w/api.php?action=query&prop=extracts&explaintext=1&format=json&titles=${enc(w)}`);
  const pages = (r.json && r.json.query && r.json.query.pages) || {};
  const page = Object.values(pages)[0];
  if (!r.ok || !page || page.missing !== undefined || !page.extract) {
    return { url: r.url, status: r.status, ok: false, error: 'not_found', text: 'Urdu Wiktionary par ye lafz nahi mila.' };
  }
  const clean = String(page.extract).replace(/^=+.*$/gm, '').replace(/\n{2,}/g, '\n').trim().slice(0, 800);
  return { url: r.url, status: r.status, ok: true, data: { word: page.title, meaning: clean }, preview: page.title + ': ' + clean.slice(0, 120) };
}

/* ---- prayer times: aladhan (free, no key) ----
   API 302 deti hai aur hit() redirect follow karta hai, is liye seedha 200 aata hai.
   METHOD 0 = "Shia Ithna-Ashari, Leva Institute, Qum". Ye owner ke liye hai - wo Shia hai. Method 1
   (Karachi/Hanafi) usko galat waqt deta hai: 1 Jan 2027, Akbarpur par farq ye tha - Fajr 10 minute,
   Maghrib 15 minute, Isha 19 minute. Method kabhi badalna nahi, aur jawab me uska naam hamesha likhna. */
async function prayer({ place }) {
  const q = String(place || '').trim();
  if (!q) return { ok: false, error: 'place_required' };
  const g = await hit(`https://geocoding-api.open-meteo.com/v1/search?name=${enc(q)}&count=1&language=en&format=json`);
  const loc = g.json && g.json.results && g.json.results[0];
  if (!loc) return { url: g.url, status: g.status, ok: false, error: 'place_not_found' };
  const d = new Date(Date.now() + 5.5 * 3600 * 1000); // Asia/Kolkata ka din
  const date = String(d.getUTCDate()).padStart(2, '0') + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + d.getUTCFullYear();
  const r = await hit(`https://api.aladhan.com/v1/timings/${date}?latitude=${loc.latitude}&longitude=${loc.longitude}&method=0`);
  const t = r.json && r.json.data && r.json.data.timings;
  if (!r.ok || !t) return { url: r.url, status: r.status, ok: false, error: 'no_timings' };
  const keep = { Fajr: t.Fajr, Sunrise: t.Sunrise, Dhuhr: t.Dhuhr, Asr: t.Asr, Maghrib: t.Maghrib, Isha: t.Isha };
  /* The method name comes back from the service itself, so the answer can never claim a method it
     did not use. */
  const meta = r.json && r.json.data && r.json.data.meta && r.json.data.meta.method;
  const method = (meta && meta.name) || 'Shia Ithna-Ashari, Leva Institute, Qum';
  return {
    url: r.url, status: r.status, ok: true,
    data: {
      place: loc.name, date, times: keep, method,
      note: 'Ye waqt Qum (Shia Ithna-Ashari, Leva Institute) ke hisaab se hain. Apni masjid ke waqt se ek-do minute ka farq ho sakta hai - masjid ka apna waqt hamesha pehle.'
    },
    preview: loc.name + ' (' + date + ', ' + method + '): Fajr ' + t.Fajr + ', Dhuhr ' + t.Dhuhr + ', Asr ' + t.Asr + ', Maghrib ' + t.Maghrib + ', Isha ' + t.Isha
  };
}

export const TOOLS = { country, weather, quran, web_search, hadith, urdu_word, prayer };

export const TOOL_DOC = `Tools you may call (pick ONE per step, at most 3 steps):
{"tool":"weather","args":{"place":"city or district name"}} - current temperature, sky, humidity, wind for a place (open-meteo).
{"tool":"country","args":{"name":"country"}} - capital and ISO code of a country (countriesnow).
{"tool":"quran","args":{"ref":"surah:ayah like 2:255"}} - one Quran ayah with Arabic and English translation (alquran.cloud).
{"tool":"web_search","args":{"query":"short search query"}} - what an encyclopedia says about a topic (Wikipedia, live, no key).
{"tool":"hadith","args":{"collection":"bukhari","number":1}} - one hadith in Urdu and English (static dataset, no key).
{"tool":"urdu_word","args":{"word":"\u06a9\u062a\u0627\u0628"}} - Urdu meaning of a word (Wiktionary).
{"tool":"prayer","args":{"place":"Akbarpur"}} - today's prayer times for a place.
{"tool":"none","args":{}} - when no tool is needed (chat, maths, coding, opinion).`;
