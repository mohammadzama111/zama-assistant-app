/* The one-call test must ask a REAL question and judge the answer, not ask the model to echo a
   fixed string. Run: node site/tests/onecall.test.mjs */
import { pickQa, judgeQa } from '../api/gateway.js';
import fs from 'node:fs';

let pass = 0, fail = 0;
const ok = (n, c, extra) => { if (c) { pass++; console.log('PASS  ' + n); } else { fail++; console.log('FAIL  ' + n + (extra !== undefined ? '  -> ' + extra : '')); } };

const seen = new Set();
let prev = null, repeats = 0;
for (let i = 0; i < 400; i++) {
  const q = pickQa();
  if (prev !== null && q.q === prev) repeats++;
  prev = q.q;
  seen.add(q.q);
}
ok('the question set has at least 25 questions', seen.size >= 25, seen.size + ' distinct in 400 picks');
ok('the same question never comes twice in a row', repeats === 0, repeats + ' back-to-back repeats');

let bad = 0;
for (const q of seen) {
  const item = { q, want: null, hint: null };
  // every question must carry a judge and a hint
  const full = [...Array(200)].map(() => pickQa()).find(x => x.q === q);
  if (!full || !full.want || !full.hint) bad++;
}
ok('every question carries a judge and an expected hint', bad === 0, bad + ' without');

ok('the right answer passes', judgeQa({ want: /tokyo/i }, 'Tokyo.') === true);
ok('a wrong answer fails', judgeQa({ want: /tokyo/i }, 'Osaka') === false);
ok('an empty answer fails', judgeQa({ want: /tokyo/i }, '') === false);
ok('a number answer is judged on the number', judgeQa({ want: /\b29\b/ }, '29') === true && judgeQa({ want: /\b29\b/ }, '28') === false);

const src = fs.readFileSync(new URL('../api/gateway.js', import.meta.url), 'utf8');
ok('the self-test no longer echoes a fixed string', !/ST_ASK/.test(src), 'ST_ASK still present');
ok('there is a one-call route', /\/onecalltest\$/.test(src) && /oneCallTest/.test(src));
/* the provider that failed must be named, not flattened to a boolean */
ok('the self-test reports which provider failed', /fell_back:\s*Array\.isArray/.test(src) && /fell_back_any/.test(src), 'fell_back still flattened');

console.log('\n' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
