// Device-flow relay for the GitHub App connection.
// GitHub's device-flow endpoints do not send CORS headers, so the browser
// cannot call them directly. This endpoint forwards exactly two fixed
// requests. It holds no client secret (device flow needs only the public
// client ID), stores nothing, and logs nothing.
const GH_HEADERS = {
  'Accept': 'application/json',
  'Content-Type': 'application/x-www-form-urlencoded',
  'User-Agent': 'zama-assistant'
};

function allowedOrigin(req) {
  const list = (process.env.GH_ALLOWED_ORIGINS || 'https://zama-assistant.vercel.app').split(',');
  const origin = req.headers.origin || '';
  return !origin || list.includes(origin);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  if (!allowedOrigin(req)) return res.status(403).json({ error: 'bad_origin' });

  const body = req.body || {};
  const step = body.step;
  const clientId = String(body.client_id || '');
  // Client IDs are public identifiers, but only accept the configured one.
  const expected = process.env.GH_APP_CLIENT_ID || '';
  if (!expected || clientId !== expected) return res.status(400).json({ error: 'bad_client' });

  let url, params;
  if (step === 'code') {
    url = 'https://github.com/login/device/code';
    params = new URLSearchParams({ client_id: clientId });
  } else if (step === 'poll') {
    const deviceCode = String(body.device_code || '');
    if (!/^[a-f0-9]{40}$/i.test(deviceCode)) return res.status(400).json({ error: 'bad_device_code' });
    url = 'https://github.com/login/oauth/access_token';
    params = new URLSearchParams({
      client_id: clientId,
      device_code: deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
    });
  } else {
    return res.status(400).json({ error: 'bad_step' });
  }

  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: GH_HEADERS,
      body: params.toString(),
      signal: AbortSignal.timeout(10000)
    });
    const data = await r.json().catch(() => null);
    if (!data) return res.status(502).json({ error: 'github_unreachable' });
    return res.status(r.ok ? 200 : r.status).json(data);
  } catch (e) {
    return res.status(502).json({ error: 'github_unreachable' });
  }
}
