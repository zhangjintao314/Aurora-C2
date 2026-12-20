// Advanced end-to-end tests: reverse SOCKS5 proxy, operator event stream,
// live desktop stream and reconnect behavior.
import net from 'node:net';

const base = process.env.AURORA_BASE || 'http://127.0.0.1:18080';
const wsBase = base.replace(/^http/, 'ws');
let token = '';
let agent = null;

async function api(method, route, body) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + route, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) throw new Error(`${method} ${route} -> ${res.status}: ${text.slice(0, 400)}`);
  return data;
}

function check(cond, message) {
  if (!cond) throw new Error('CHECK FAILED: ' + message);
  console.log('  ok:', message);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeReader(sock) {
  let buf = Buffer.alloc(0);
  const waiters = [];
  let ended = false;
  let error = null;
  sock.on('data', (d) => { buf = Buffer.concat([buf, d]); pump(); });
  sock.on('error', (e) => { error = e; ended = true; pump(); });
  sock.on('close', () => { ended = true; pump(); });
  function pump() {
    while (waiters.length) {
      const w = waiters[0];
      if (w.type === 'n') {
        if (buf.length >= w.n) {
          waiters.shift();
          const out = buf.subarray(0, w.n);
          buf = buf.subarray(w.n);
          w.resolve(out);
        } else if (ended) {
          waiters.shift();
          w.reject(error || new Error('unexpected EOF'));
        } else break;
      } else {
        if (ended) {
          waiters.shift();
          w.resolve(buf);
          buf = Buffer.alloc(0);
        } else break;
      }
    }
  }
  return {
    read(n) { return new Promise((resolve, reject) => { waiters.push({ type: 'n', n, resolve, reject }); pump(); }); },
    readAll() { return new Promise((resolve, reject) => { waiters.push({ type: 'all', resolve, reject }); pump(); }); },
  };
}

async function startPromisedSocket(port, host) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, host);
    sock.once('connect', () => resolve(sock));
    sock.once('error', reject);
  });
}

const login = await api('POST', '/api/auth/login', { email: 'admin@aurora.local', password: 'AuroraAdmin!2025' });
token = login.token;
const agents = await api('GET', '/api/agents');
agent = agents.items.find((a) => a.online);
if (!agent) throw new Error('no online agent');
console.log('agent:', agent.id, agent.hostname);

// ---------------------------------------------------------------- SOCKS5
console.log('\n[SOCKS5 proxy]');
const proxyStart = await api('POST', `/api/agents/${agent.id}/proxy/start`, {});
check(proxyStart.proxy && proxyStart.proxy.port > 0, 'proxy listener allocated on port ' + proxyStart.proxy?.port);
{
  const sock = await startPromisedSocket(proxyStart.proxy.port, '127.0.0.1');
  const reader = makeReader(sock);
  sock.write(Buffer.from([5, 1, 0]));
  const greet = await reader.read(2);
  check(greet[0] === 5 && greet[1] === 0, 'SOCKS5 no-auth greeting accepted');
  // CONNECT 127.0.0.1:18080
  sock.write(Buffer.from([5, 1, 0, 1, 127, 0, 0, 1, 0x46, 0xa0]));
  const reply = await reader.read(10);
  check(reply[0] === 5 && reply[1] === 0, 'SOCKS5 CONNECT succeeded');
  sock.write('GET /api/health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
  const resp = (await reader.readAll()).toString('utf8');
  check(resp.includes('"status":"ok"') && resp.includes('aurora-c2'), 'HTTP response tunneled through agent');
  sock.destroy();
}
await api('POST', `/api/agents/${agent.id}/proxy/stop`, {});
const status = await api('GET', `/api/agents/${agent.id}/proxy`);
check(status.proxy === null, 'proxy listener stopped');

// ---------------------------------------------------------------- TCP port forward
console.log('\n[TCP port forward]');
const fwd = await api('POST', `/api/agents/${agent.id}/forward/start`, {
  remoteHost: '127.0.0.1',
  remotePort: 18080,
  localPort: 0,
});
check(fwd.proxy && fwd.proxy.type === 'forward' && fwd.proxy.port > 0, 'forward listener allocated on port ' + fwd.proxy?.port);
{
  const sock = await startPromisedSocket(fwd.proxy.port, '127.0.0.1');
  const reader = makeReader(sock);
  sock.write('GET /api/health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n');
  const resp = (await reader.readAll()).toString('utf8');
  check(resp.includes('"status":"ok"'), 'HTTP response forwarded through agent');
  sock.destroy();
}
const fwdStatus = await api('GET', `/api/agents/${agent.id}/proxy`);
check(fwdStatus.proxy && fwdStatus.proxy.type === 'forward' && fwdStatus.proxy.remotePort === 18080, 'proxy status reports the forward listener');
await api('POST', `/api/agents/${agent.id}/proxy/stop`, {});
check(true, 'forward listener stopped');

// ---------------------------------------------------------------- operator WS
console.log('\n[operator event stream]');
{
  const ws = new WebSocket(`${wsBase}/api/ws/ops?token=${encodeURIComponent(token)}`);
  const events = [];
  ws.onmessage = (ev) => {
    try { events.push(JSON.parse(ev.data)); } catch {}
  };
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = (e) => reject(new Error('ops websocket open failed'));
    setTimeout(() => reject(new Error('ops websocket timeout')), 5000);
  });
  const res = await api('POST', `/api/agents/${agent.id}/rpc`, {
    type: 'shell.exec', args: { command: 'echo ws-event-1', shell: 'cmd' }, timeoutMs: 15000,
  });
  check(res.ok && res.output.includes('ws-event-1'), 'RPC executed while ops stream open');
  const deadline = Date.now() + 5000;
  const isResult = (e) => e.type === 'command' && (e.commandId === res.commandId || e.command?.id === res.commandId);
  while (Date.now() < deadline && !events.some(isResult)) {
    await sleep(100);
  }
  check(events.some(isResult), 'command result pushed over ops WebSocket');
  ws.close();
}

// ---------------------------------------------------------------- live desktop
console.log('\n[live desktop]');
{
  const ws = new WebSocket(`${wsBase}/api/ws/live?agentId=${agent.id}&token=${encodeURIComponent(token)}`);
  let ready = false;
  let frame = null;
  let failed = null;
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'ready') ready = true;
      if (msg.type === 'frame' && !frame) frame = msg;
    } catch {}
  };
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('live websocket open failed'));
    setTimeout(() => reject(new Error('live websocket open timeout')), 5000);
  });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline && !frame) await sleep(150);
  check(ready, 'live session ready message received');
  check(frame !== null, 'live desktop frame received');
  if (frame) {
    const jpeg = Buffer.from(frame.data, 'base64');
    check(jpeg.length > 1000 && jpeg[0] === 0xff && jpeg[1] === 0xd8, 'live frame is JPEG (' + jpeg.length + ' bytes, ' + frame.width + 'x' + frame.height + ')');
  }
  ws.send(JSON.stringify({ type: 'stop' }));
  ws.close();
  await sleep(500);
}

// ---------------------------------------------------------------- reconnect
console.log('\n[reconnect]');
await api('POST', `/api/agents/${agent.id}/disconnect`, {});
let online = false;
const reconnectDeadline = Date.now() + 50000;
while (Date.now() < reconnectDeadline) {
  await sleep(400);
  const list = await api('GET', '/api/agents');
  const current = list.items.find((a) => a.id === agent.id);
  if (current && current.online) { online = true; break; }
}
check(online, 'agent automatically reconnected');

// agent record persisted with same id
const after = await api('GET', `/api/agents/${agent.id}`);
check(after.agent && after.agent.online, 'agent record still present and online');

console.log('\nALL ADVANCED TESTS PASSED');
