/* Arithmetic, date and unit questions are computed, never asked of a model.
   On 31 Dec 2026 the gateway's own live test got 147932 for 861*172 (a model's slip), and the product
   answered "aaj mangalwar hai" on a Thursday. These tests pin the exact numbers and prove the gateway
   answers them without a provider.
   Run: node site/tests/local.test.mjs */
import { evalExpr, matchCalc, runCalc, matchUnits, runUnits, runDate, answerLocal } from '../api/_local.js';
import { localFirstAnswer, judgeAnswer } from '../api/gateway.js';

let pass = 0, fail = 0;
const ok = (n, c, extra) => { if (c) { pass++; console.log('PASS  ' + n); } else { fail++; console.log('FAIL  ' + n + (extra !== undefined ? '  -> ' + extra : '')); } };

const CASES = [
  ['861*172', 148092], ['900*807', 726300], ['809*238', 192542], ['102*826', 84252],
  ['100*782', 78200], ['212*320', 67840], ['201*599', 120399], ['535*625', 334375],
  ['281*338', 94978], ['159*702', 111618], ['864*846', 730944], ['709*736', 521824],
  ['(12+8)/4', 5], ['(1250-250)*3', 3000], ['-5*3', -15], ['-7-(-3)', -4],
  ['2^10', 1024], ['9^3', 729], ['1000/8', 125], ['7/2', 3.5],
  ['0.1+0.2', 0.3], ['1.5*4', 6], ['4500*18%', 810], ['250+250*10%', 275],
  ['123456789*987654321', 121932631112635260], ['99999*99999', 9999800001],
  ['(2+3)*(4+6)', 50], ['100-45-5', 50], ['2+3*4', 14], ['((7))', 7]
];
let bad = 0;
for (const [expr, want] of CASES) {
  const r = evalExpr(expr);
  if (!r.ok || Math.abs(r.value - want) > 1e-6) { bad++; console.log('   ' + expr + ' -> ' + JSON.stringify(r) + ' want ' + want); }
}
ok('all ' + CASES.length + ' arithmetic cases give the exact expected number', bad === 0, bad + ' wrong');

for (const b of ['100/0', '2^999', '((1+2)', '1+', 'alert(1)', 'abc', '', '1 2 3']) ok('refuses "' + b + '"', evalExpr(b).ok === false);

const po = runCalc(matchCalc('4500 ka 18 percent kitna hai')).data;
ok('percent of: 4500 ka 18% = 810', po.value === 810, JSON.stringify(po));
const pl = runCalc(matchCalc('4500 me se 18% nikaal ke batao kitna bachega')).data;
ok('percent left: 4500 - 18% = 3690', pl.value === 3690 && pl.cut === 810, JSON.stringify(pl));

const d = runDate({ what: 'date' }).data;
ok('date answer names a weekday and a year', /(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), \d{1,2} \w+ \d{4}/.test(d.answer), d.answer);

const conv = (q) => { const a = matchUnits(q); return a ? runUnits(a).data : null; };
ok('5 km = 3.1069 miles', conv('5 km in miles')?.value === 3.1069, JSON.stringify(conv('5 km in miles')));
ok('10 kg = 22.0462 pounds', conv('10 kg in pounds')?.value === 22.0462, JSON.stringify(conv('10 kg in pounds')));
ok('100 F = 37.7778 C', conv('100 F in C')?.value === 37.7778, JSON.stringify(conv('100 F in C')));
ok('37 C = 98.6 F', conv('37 C in F')?.value === 98.6, JSON.stringify(conv('37 C in F')));
ok('2 hours = 120 minutes', conv('2 hours in minutes')?.value === 120, JSON.stringify(conv('2 hours in minutes')));
ok('does not convert across families', matchUnits('5 kg in km') === null);
ok('a normal question is left to the model', answerLocal('capital of India kya hai') === null);
/* The gateway's live test asks it in words; that phrasing must land on the calculator too. */
const lt = answerLocal('What is 861 multiplied by 172? Reply with the number only, no words.');
ok('the live test wording is answered locally and exactly', !!lt && lt.value === 148092 && judgeAnswer('148092', lt.answer), JSON.stringify(lt));
ok('an IP address is not arithmetic', answerLocal('mera ip 192.168.1.1 kya hai') === null);

/* The gateway's own path: the last user message is answered locally, so no provider is touched. */
let wrong = 0;
for (const [expr, want] of CASES) {
  const a = localFirstAnswer([{ role: 'system', content: 'x' }, { role: 'user', content: expr + ' kitna hai' }]);
  if (!a || !judgeAnswer(String(want), a.answer)) { wrong++; console.log('   ' + expr + ' -> ' + JSON.stringify(a)); }
}
ok('all ' + CASES.length + ' arithmetic answers come from the local path', wrong === 0, wrong + ' wrong');
ok('the date question is answered locally', /Aaj /.test(localFirstAnswer([{ role: 'user', content: 'aaj kaun sa din hai' }])?.answer || ''));
ok('a normal question returns null so the model handles it', localFirstAnswer([{ role: 'user', content: 'capital of India' }]) === null);

console.log('\n' + pass + ' PASS / ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
