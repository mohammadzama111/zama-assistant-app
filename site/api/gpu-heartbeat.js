// api/gpu-heartbeat.js - GPU page ka sach, ek jagah.
//
// Do kaam:
//   POST  Colab notebook har 60 second "main zinda hoon" bhejta hai. { note?: "..." }
//   GET   Jarvis ka GPU page padhta hai: aakhri heartbeat kab aaya.
//
// Kyun heartbeat: Colab ka koi public API nahi hai jisse bahar se pata chale ki tumhara session
// zinda hai ya band. Koi bhi site ye nahi bata sakti. Isliye sach sirf itna hai: notebook khud
// bolta hai. Isliye page bhi sirf "aakhri heartbeat" dikhata hai - "GPU kaam kar raha hai" nahi.
//
// Kahaan rehta hai: wahi Upstash Redis jo gateway pehle se use karta hai (livetest/lastselftest
// bhi wahin rehte hain). Koi naya DB nahi, koi naya account nahi.
//
// Token: Jarvis ka public app token (X-Zama-Token). Wo site ke bundle me hi public hai, is liye
// ye scanner-rokh hai, asli auth nahi - jo token padh le wo jhoothi heartbeat bhej sakta hai.
// Isi liye page "heartbeat aaya" se aage kuch nahi kehta.

const KEY = 'zama:gpu:hb';
/* Test beat ki apni jagah. Do kaam isse hote hain: asli heartbeat ko test se alag rakha jata hai,
   aur page "aakhri asli beat" ki ginti me test ko kabhi nahi ginta. Pehle dono ek hi key me jaate
   the, is liye ek test beat page par "Notebook chalu hai" jhooth bol sakta tha (2 Jan ko hua). */
const TKEY = 'zama:gpu:hb:test';
const APP_TOKEN = String(process.env.ZAMA_APP_TOKEN || '7a55bb58e9fe9934cee3a1525d26694a').trim();
const PREV_TOKEN = String(process.env.ZAMA_APP_TOKEN_PREV || '').trim();
const ALIVE_SEC = 660;          // 11 min. ComfyUI ek image 5-10 min leta hai aur us waqt bhi
                                // heartbeat aata rehna chahiye; 3 min jhoothi laal de raha tha.
const ALLOWED = [
  'https://jarvis-sigma-lac.vercel.app',
  'https://zama-assistant.vercel.app',
  'http://localhost:3000',
];

function cors(req, res) {
  const origin = String((req.headers && req.headers.origin) || '');
  res.setHeader('Access-Control-Allow-Origin', ALLOWED.includes(origin) ? origin : ALLOWED[0]);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, x-zama-token');
  res.setHeader('Cache-Control', 'no-store');
}

function tokenOk(req) {
  const h = String((req.headers && (req.headers['x-zama-token'] || req.headers['X-Zama-Token'])) || '').trim();
  const q = String((req.query && req.query.t) || '').trim();
  const got = h || q;
  if (!got) return false;
  return got === APP_TOKEN || (PREV_TOKEN && got === PREV_TOKEN);
}

async function redis(cmds) {
  const url = process.env.UPSTASH_REDIS_REST_URL, token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  try {
    const r = await fetch(url + '/pipeline', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmds),
    });
    if (!r.ok) return null;
    const d = await r.json();
    return Array.isArray(d) ? d : null;
  } catch (e) {
    return null;
  }
}

function ageOf(ts) {
  const t = Date.parse(ts);
  if (!isFinite(t)) return null;
  return Math.max(0, Math.round((Date.now() - t) / 1000));
}

export default async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  const store = await redis([['GET', KEY], ['GET', TKEY]]);
  if (store === null) {
    // Sach batao, guess nahi: bina store ke status pata nahi chalta.
    return res.status(200).json({
      ok: false, error: 'store_unavailable',
      line: 'Status ka store abhi set nahi hai, is liye pata nahi chal raha ki GPU chalu hai ya band.',
    });
  }

  if (req.method === 'GET') {
    const raw = store[0] && store[0].result;
    /* Test beat sirf apni line ke liye hai - status isse nahi banta. */
    let test = null;
    const rawTest = store[1] && store[1].result;
    if (rawTest) {
      let t = {};
      try { t = JSON.parse(rawTest) || {}; } catch (e) { t = {}; }
      const tAge = ageOf(t.ts);
      if (tAge !== null && tAge < ALIVE_SEC) test = { ts: t.ts || null, ageSec: tAge, note: t.note || '' };
    }
    if (!raw) {
      return res.status(200).json({
        ok: true, found: false, ts: null, ageSec: null, alive: false, aliveSec: ALIVE_SEC, test,
        line: test
          ? 'Asli heartbeat nahi mila. Sirf ek test beat ' + test.ageSec + 's pehle aaya tha - usse status nahi banta.'
          : 'Koi heartbeat nahi mila. GPU abhi chalu nahi hai.',
      });
    }
    let rec = {};
    try { rec = JSON.parse(raw) || {}; } catch (e) { rec = {}; }
    const ageSec = ageOf(rec.ts);
    const alive = ageSec !== null && ageSec < ALIVE_SEC;
    return res.status(200).json({
      ok: true, found: true, ts: rec.ts || null, ageSec, alive, aliveSec: ALIVE_SEC,
      note: rec.note || '',
      test,
      line: alive
        ? 'Aakhri heartbeat ' + ageSec + 's pehle aaya.'
        : 'Aakhri heartbeat ' + (ageSec === null ? 'kabhi' : ageSec + 's') + ' pehle aaya tha - session band lagta hai.',
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'method', line: 'Sirf GET ya POST chalta hai.' });
  }
  if (!tokenOk(req)) {
    return res.status(401).json({ ok: false, error: 'bad_token', line: 'Token galat hai.' });
  }
  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  const note = String(body.note || '').slice(0, 120).replace(/[<>\r\n]/g, ' ');
  /* test:true wala beat asli heartbeat ko chhoota hi nahi. Wo alag key me jaata hai, taaki page
     "notebook chalu hai" na keh de. */
  const isTest = body.test === true || body.test === 'true' || body.src === 'test';
  const rec = { ts: new Date().toISOString(), note, src: isTest ? 'test' : 'colab' };
  const wrote = await redis([['SET', isTest ? TKEY : KEY, JSON.stringify(rec), 'EX', String(60 * 60 * 24)]]);
  if (wrote === null) {
    return res.status(200).json({ ok: false, error: 'store_unavailable', line: 'Heartbeat save nahi hua.' });
  }
  return res.status(200).json({ ok: true, ts: rec.ts, test: isTest });
}
