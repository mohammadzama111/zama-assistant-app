/* Heartbeat: ek test beat ko asli beat se alag rakhna.
   Kyun: 2 Jan ko page par "Notebook chalu hai" green dikha, jabki koi notebook nahi chal raha tha -
   wo beat agent ne test ke liye bheja tha. Dono ek hi key me jaate the. Ab test ki apni key hai,
   aur GET usse alag lautata hai, taaki page usse status na banaye.
   Run: node tests/gpu-heartbeat.test.mjs */
let pass = 0, fail = 0;
const ok = (n, c, extra) => { if (c) { pass++; console.log('PASS  ' + n); } else { fail++; console.log('FAIL  ' + n + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); } };

const KEY = 'zama:gpu:hb', TKEY = 'zama:gpu:hb:test';
const TOKEN = '7a55bb58e9fe9934cee3a1525d26694a';

/* Ek chhota Redis jo sirf wahi commands samajhta hai jo ye file bhejti hai. */
const store = new Map();
const writes = [];
globalThis.fetch = async (url, opts) => {
  if (String(url).indexOf('/pipeline') === -1) throw new Error('unexpected url ' + url);
  const cmds = JSON.parse(opts.body);
  const out = cmds.map((c) => {
    const op = String(c[0]).toUpperCase();
    if (op === 'GET') return { result: store.has(c[1]) ? store.get(c[1]) : null };
    if (op === 'SET') { store.set(c[1], c[2]); writes.push(c[1]); return { result: 'OK' }; }
    return { result: null };
  });
  return { ok: true, status: 200, json: async () => out };
};
process.env.UPSTASH_REDIS_REST_URL = 'https://fake.upstash.test';
process.env.UPSTASH_REDIS_REST_TOKEN = 'fake';

const { default: handler } = await import('../api/gpu-heartbeat.js');

function res() {
  const r = { code: 200, body: null, headers: {} };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.status = (c) => { r.code = c; return r; };
  r.json = (o) => { r.body = o; return r; };
  r.end = () => r;
  return r;
}
const post = (body, token) => ({ method: 'POST', body, headers: token === null ? {} : { 'x-zama-token': token } });
const get = () => ({ method: 'GET', headers: {} });

// 1. bina token koi beat nahi
let r = res(); await handler(post({ note: 'x' }, null), r);
ok('a beat without the token is refused', r.code === 401, r.code);

// 2. test beat asli key ko chhoota hi nahi
store.clear(); writes.length = 0;
r = res(); await handler(post({ note: 'test beat', test: true }, TOKEN), r);
ok('a test beat is accepted and marked as test', r.code === 200 && r.body.ok === true && r.body.test === true, r.body);
ok('a test beat writes only the test key', writes.length === 1 && writes[0] === TKEY, writes);
ok('the real heartbeat key was not written', !store.has(KEY));

// 3. sirf test beat ho to status "nahi mila" hi rehta hai
r = res(); await handler(get(), r);
ok('with only a test beat, found stays false', r.body.found === false, r.body);
ok('with only a test beat, alive stays false', r.body.alive === false, r.body);
ok('the test beat is reported separately with its age', r.body.test && typeof r.body.test.ageSec === 'number', r.body.test);
ok('the line says the test beat does not make a status', /test beat/i.test(r.body.line) && /status nahi/i.test(r.body.line), r.body.line);

// 4. asli beat aane par status asli beat se banta hai, test alag rehta hai
writes.length = 0;
r = res(); await handler(post({ note: 'colab beat' }, TOKEN), r);
ok('a real beat writes the real key', writes.length === 1 && writes[0] === KEY, writes);
r = res(); await handler(get(), r);
ok('a real beat makes found and alive true', r.body.found === true && r.body.alive === true, r.body);
ok('the real note comes through', r.body.note === 'colab beat', r.body.note);
ok('the test beat is still listed separately', r.body.test && r.body.test.note === 'test beat', r.body.test);

// 5. purana test beat status me nahi ghusna chahiye
store.set(TKEY, JSON.stringify({ ts: new Date(Date.now() - 3600 * 1000).toISOString(), note: 'old test' }));
r = res(); await handler(get(), r);
ok('an old test beat is not reported as a live test', r.body.test === null, r.body.test);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
