// Verify the agent WebSocket rejects malformed hello frames without touching
// the database. Requires a running control plane.
import crypto from 'node:crypto';

const base = process.env.AURORA_BASE || 'http://127.0.0.1:18080';
const wsUrl = base.replace(/^http/, 'ws') + '/ws/agent';

async function api(method, route, body, token) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + route, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${route} -> ${res.status}: ${text.slice(0, 200)}`);
  return data;
}

function sendHello(hello) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => { ws.close(); reject(new Error('timeout waiting for error frame')); }, 8000);
    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'hello', payload: hello }));
    };
    ws.onmessage = (event) => {
      clearTimeout(timer);
      ws.close();
      resolve(String(event.data));
    };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('websocket error')); };
  });
}

const login = await api('POST', '/api/auth/login', { email: 'admin@aurora.local', password: 'AuroraAdmin!2025' });
const licenses = await api('GET', '/api/licenses', undefined, login.token);
const license = licenses.items.find((l) => l.name === 'Dev License') || licenses.items[0];
if (!license) throw new Error('no license available');

const goodId = crypto.randomUUID();
const baseHello = {
  agentId: goodId,
  licenseKey: license.key,
  name: 'validation-test',
  hostname: 'ZJT',
  username: 'test',
  os: 'windows',
  arch: 'amd64',
  version: '1.0.0',
  pid: 1,
  capabilities: ['shell'],
};

let msg = await sendHello({ ...baseHello, agentId: 'bad..id' });
if (!msg.includes('"type":"error"')) throw new Error('invalid agent id was not rejected: ' + msg);
console.log('ok: invalid agent id rejected');

msg = await sendHello({ ...baseHello, name: 'x'.repeat(300) });
if (!msg.includes('"type":"error"')) throw new Error('overlong hello field was not rejected: ' + msg);
console.log('ok: overlong hello field rejected');

msg = await sendHello({ ...baseHello, agentId: crypto.randomUUID(), licenseKey: 'AUR-NOPE-NOPE-NOPE-NOPE-NOPE' });
if (!msg.includes('"type":"error"')) throw new Error('unknown license was not rejected: ' + msg);
console.log('ok: unknown license rejected');

console.log('\nALL HELLO VALIDATION TESTS PASSED');
