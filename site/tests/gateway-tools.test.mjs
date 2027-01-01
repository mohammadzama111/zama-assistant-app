// Gateway ke naye tools: hadith (static CDN), urdu_word (Wiktionary), prayer (aladhan).
// Asli calls 1 Jan ko naape gaye; yahan raasta aur har fail ka saaf jawab check hota hai.
// Run: node tests/gateway-tools.test.mjs
let pass = 0, fail = 0;
const ok = (n, c, extra) => { if (c) { pass++; console.log('PASS  ' + n); } else { fail++; console.log('FAIL  ' + n + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); } };

const realFetch = global.fetch;
const calls = [];
function route(map) {
  global.fetch = async (url) => {
    const u = String(url);
    calls.push(u);
    for (const [needle, answer] of Object.entries(map)) {
      if (u.includes(needle)) return { ok: true, status: 200, text: async () => JSON.stringify(answer), json: async () => answer, headers: { get: () => 'application/json' } };
    }
    return { ok: false, status: 404, text: async () => 'not found', json: async () => ({}), headers: { get: () => 'application/json' } };
  };
}

const { TOOLS } = await import('../api/_gwtools.js');

// --- hadith ---
calls.length = 0;
route({
  'urd-bukhari/1.json': { metadata: { name: 'Sahih al Bukhari' }, hadiths: [{ hadithnumber: 1, text: 'اردو متن' }] },
  'eng-bukhari/1.json': { metadata: { name: 'Sahih al Bukhari' }, hadiths: [{ hadithnumber: 1, text: 'English text' }] },
});
let r = await TOOLS.hadith({ collection: 'bukhari', number: 1 });
ok('a hadith comes back in Urdu and English', r.ok && r.data.urdu === 'اردو متن' && r.data.english === 'English text', r);
ok('it asks the CDN for that one hadith, not the whole book', calls.some(u => u.endsWith('/editions/urd-bukhari/1.json')) && !calls.some(u => u.endsWith('/urd-bukhari.json')), calls);
ok('it names the collection in the preview', /Sahih al Bukhari 1/.test(r.preview), r.preview);
r = await TOOLS.hadith({ collection: 'notabook', number: 1 });
ok('an unknown collection is refused, not guessed', r.ok === false && r.error === 'unknown_collection', r);
r = await TOOLS.hadith({ collection: 'bukhari', number: 0 });
ok('a bad hadith number is refused', r.ok === false && r.error === 'number_required', r);
r = await TOOLS.hadith({ collection: 'muslim', number: 5 });
ok('a missing hadith says not_found, not an empty answer', r.ok === false && r.error === 'not_found', r);

// --- urdu word ---
route({ 'ur.wiktionary.org': { query: { pages: { 7469: { title: 'کتاب', extract: '== فارسی ==\n\n=== اسم ===\nکتاب (جمع کتب)\n' } } } } });
r = await TOOLS.urdu_word({ word: 'کتاب' });
ok('an Urdu word gives a meaning', r.ok && /کتاب/.test(r.data.meaning) && !/==/.test(r.data.meaning), r.data);
route({ 'ur.wiktionary.org': { query: { pages: { 1: { title: 'ززز', missing: '' } } } } });
r = await TOOLS.urdu_word({ word: 'ززز' });
ok('a word that is not there says so plainly', r.ok === false && r.error === 'not_found', r);

// --- prayer ---
route({
  'geocoding-api.open-meteo.com': { results: [{ name: 'Akbarpur', latitude: 26.42, longitude: 82.53 }] },
  'api.aladhan.com': { data: { timings: { Fajr: '05:35', Sunrise: '06:48', Dhuhr: '12:03', Asr: '14:59', Maghrib: '17:34', Isha: '18:22' }, meta: { method: { id: 0, name: 'Shia Ithna-Ashari, Leva Institute, Qum' } } } },
});
calls.length = 0;
r = await TOOLS.prayer({ place: 'Akbarpur' });
ok('prayer times come back for the place', r.ok && r.data.times.Fajr === '05:35' && r.data.place === 'Akbarpur', r);
ok('the Shia method is the one asked for', calls.some(u => /method=0(\b|$)/.test(u)), calls);
ok('the answer names the method it used', /Shia Ithna-Ashari/.test(r.data.method) && /Shia Ithna-Ashari/.test(r.preview), [r.data.method, r.preview]);
ok('aladhan is asked with coordinates and a date', calls.some(u => /api\.aladhan\.com\/v1\/timings\/\d{2}-\d{2}-\d{4}\?latitude=26\.42/.test(u)), calls);
ok('the note says Qum and that the masjid comes first', /Qum/.test(r.data.note) && /masjid/.test(r.data.note), r.data.note);
route({ 'geocoding-api.open-meteo.com': { results: [] } });
r = await TOOLS.prayer({ place: 'zzzz' });
ok('an unknown place is a clean failure', r.ok === false && r.error === 'place_not_found', r);

global.fetch = realFetch;
console.log('\n' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
