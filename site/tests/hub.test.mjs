// api/hub.js: ek box, sahi jagah bhejna, aur jawab par served_by.
// Run: node tests/hub.test.mjs
let pass = 0, fail = 0;
const ok = (n, c, extra) => { if (c) { pass++; console.log('PASS  ' + n); } else { fail++; console.log('FAIL  ' + n + (extra !== undefined ? '  -> ' + JSON.stringify(extra) : '')); } };
const realFetch = global.fetch;

function fakeRes() {
  const res = { code: 200, body: null };
  res.status = (c) => { res.code = c; return res; };
  res.json = (o) => { res.body = o; return res; };
  return res;
}
const hub = (await import('../api/hub.js')).default;

// GET tells the page which tiles are real
delete process.env.JARVIS_ASK_URL; delete process.env.ULTON_URL; delete process.env.ULTRON_URL;
let res = fakeRes();
await hub({ method: 'GET', headers: {} }, res);
ok('only the assistants that exist are marked live', res.body.ok && res.body.live.zama === true && res.body.live.jarvis === false && res.body.live.ultron === false, res.body);

process.env.ULTON_URL = 'http://x';
res = fakeRes();
await hub({ method: 'GET', headers: {} }, res);
ok('a typo in an env name does not turn a tile on', res.body.live.ultron === false, res.body);
delete process.env.ULTON_URL;

res = fakeRes();
await hub({ method: 'GET' }, fakeRes());
res = fakeRes();
await hub({ method: 'PUT', headers: {} }, res);
ok('only GET and POST are allowed', res.code === 405, res.code);

res = fakeRes();
await hub({ method: 'POST', headers: {}, body: { q: '   ' } }, res);
ok('an empty question is refused', res.code === 400 && res.body.error === 'empty', res.body);

// arithmetic is answered locally, never by a model
res = fakeRes();
await hub({ method: 'POST', headers: {}, body: { q: '861 * 172' } }, res);
ok('maths is answered by the calculator, not a model', res.body.ok && res.body.served_by.indexOf('local') === 0 && /148092/.test(res.body.answer), res.body);

// jarvis tile: configured but the answer must carry a served_by
process.env.JARVIS_ASK_URL = 'https://jarvis.example/api/ask';
process.env.JARVIS_ASK_TOKEN = 't';
global.fetch = async (url, opts) => {
  ok('jarvis is called with the app token', /x-zama-token/.test(JSON.stringify(opts.headers)) && String(url).includes('/api/ask'));
  return { ok: true, status: 200, json: async () => ({ answer: 'Delhi me dhoop hai.', served_by: 'gemini-flash' }) };
};
res = fakeRes();
await hub({ method: 'POST', headers: {}, body: { q: 'mausam', who: 'jarvis' } }, res);
ok('the jarvis answer comes back with its served_by', res.body.ok && res.body.answer === 'Delhi me dhoop hai.' && res.body.served_by === 'gemini-flash', res.body);

// jarvis down: a clean failure, not a fake answer
global.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
res = fakeRes();
await hub({ method: 'POST', headers: {}, body: { q: 'mausam', who: 'jarvis' } }, res);
ok('a broken jarvis says so instead of inventing an answer', res.body.ok === false && res.body.error === 'jarvis_503', res.body);

// ultron not configured
delete process.env.ULTON_URL;
res = fakeRes();
await hub({ method: 'POST', headers: {}, body: { q: 'hello', who: 'ultron' } }, res);
ok('ultron without a URL is not_configured', res.body.ok === false && res.body.error === 'not_configured', res.body);

// an unknown assistant name falls back to zama, it never reaches an arbitrary function
res = fakeRes();
await hub({ method: 'POST', headers: {}, body: { q: '2+2', who: 'constructor' } }, res);
ok('an unknown name cannot pick a function', res.body.who === 'zama' && res.body.ok, res.body);

// rate limit
const hdrs = { 'x-forwarded-for': '9.9.9.9' };
let last = null;
for (let i = 0; i < 21; i++) { res = fakeRes(); await hub({ method: 'POST', headers: hdrs, body: { q: '2+2' } }, res); last = res; }
ok('the 21st question in an hour from one address is refused', last.code === 429 && last.body.error === 'too_many', [last.code, last.body]);

global.fetch = realFetch;
console.log('\n' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
