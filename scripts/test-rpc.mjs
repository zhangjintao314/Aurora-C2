// End-to-end API/agent smoke tests. Requires a running control plane and a
// connected agent. Usage: node scripts/test-rpc.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const base = process.env.AURORA_BASE || 'http://127.0.0.1:18080';
let token = '';
let agent = null;

async function api(method, route, body, rawToken) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (rawToken) headers.Authorization = `Bearer ${rawToken}`;
  const res = await fetch(base + route, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  if (!res.ok) {
    const err = new Error(`${method} ${route} -> ${res.status}: ${text.slice(0, 400)}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function rpc(type, args = {}, timeoutMs = 30000) {
  const started = Date.now();
  const res = await api('POST', `/api/agents/${agent.id}/rpc`, { type, args, timeoutMs }, token);
  console.log(`- ${type} (${Date.now() - started}ms) ok=${res.ok}${res.error ? ' error=' + res.error : ''}` +
    (res.output ? ` output=${JSON.stringify(res.output.slice(0, 120))}` : ''));
  return res;
}

function check(cond, message) {
  if (!cond) throw new Error('CHECK FAILED: ' + message);
  console.log('  ok:', message);
}

const login = await api('POST', '/api/auth/login', { email: 'admin@aurora.local', password: 'AuroraAdmin!2025' });
token = login.token;
const agents = await api('GET', '/api/agents', undefined, token);
agent = agents.items.find((a) => a.online) || agents.items[0];
if (!agent) throw new Error('no agent registered');
console.log('agent:', agent.id, agent.hostname, 'online=' + agent.online);
if (!agent.online) throw new Error('agent is offline');

// shell
let r = await rpc('shell.exec', { command: 'echo hello-aurora & whoami', shell: 'cmd' });
check(r.ok && r.output.includes('hello-aurora'), 'cmd shell execution');
check(r.data && r.data.exitCode === 0, 'cmd exit code 0');
r = await rpc('shell.exec', { command: 'Write-Output "ps-aurora"', shell: 'powershell' });
check(r.ok && r.output.includes('ps-aurora'), 'powershell execution');
r = await rpc('shell.exec', { command: 'exit 7', shell: 'cmd' });
check(r.ok && r.data.exitCode === 7, 'non-zero exit code reported');

// environment / processes
r = await rpc('env.check');
check(r.ok && r.data && typeof r.data.suspicious === 'boolean', 'env.check returns environment data');
r = await rpc('process.list');
check(r.ok && Array.isArray(r.data.processes) && r.data.processes.length > 5, 'process.list returns processes');

// files
r = await rpc('file.list', { path: 'D:\\deepseek' });
check(r.ok && r.data.entries.some((e) => e.name === 'server'), 'file.list lists workspace');

const srcPath = path.resolve('data/e2e-download-source.txt');
const srcContent = 'aurora-e2e-' + crypto.randomUUID() + '\nline two\n';
fs.writeFileSync(srcPath, srcContent);
const srcHash = crypto.createHash('sha256').update(srcContent).digest('hex');
r = await rpc('file.download', { path: srcPath });
check(r.ok && r.data.artifactId, 'file.download returns artifact id');
{
  const res = await fetch(`${base}/api/artifacts/${r.data.artifactId}/download`, { headers: { Authorization: `Bearer ${token}` } });
  check(res.ok, 'artifact download HTTP 200');
  const buf = Buffer.from(await res.arrayBuffer());
  check(crypto.createHash('sha256').update(buf).digest('hex') === srcHash, 'downloaded file content matches');
  await api('DELETE', `/api/artifacts/${r.data.artifactId}`, undefined, token);
}

// upload
const uploadTarget = path.resolve('data/e2e-uploaded.txt');
const uploadContent = 'upload-test-' + crypto.randomUUID();
fs.writeFileSync(path.resolve('data/e2e-upload-source.txt'), uploadContent);
const form = new FormData();
form.append('path', uploadTarget);
form.append('file', new Blob([uploadContent]), 'e2e-upload.txt');
{
  const res = await fetch(`${base}/api/agents/${agent.id}/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const text = await res.text();
  check(res.ok, 'upload request accepted: ' + text.slice(0, 200));
  check(fs.existsSync(uploadTarget) && fs.readFileSync(uploadTarget, 'utf8') === uploadContent, 'uploaded file written on target');
  fs.unlinkSync(uploadTarget);
}

// screen capture
r = await rpc('screen.capture', { quality: 40 }, 30000);
check(r.ok && r.data && r.data.artifactId, 'screen.capture artifact id');
{
  const res = await fetch(`${base}/api/artifacts/${r.data.artifactId}/download`, { headers: { Authorization: `Bearer ${token}` } });
  check(res.ok, 'screenshot download HTTP 200');
  const buf = Buffer.from(await res.arrayBuffer());
  check(buf.length > 1000 && buf[0] === 0xff && buf[1] === 0xd8, 'screenshot is a JPEG');
  await api('DELETE', `/api/artifacts/${r.data.artifactId}`, undefined, token);
}

// clipboard round-trip without changing existing text content
{
  const before = await rpc('clipboard.get');
  console.log('  clipboard text length:', before.ok && before.data?.text?.length);
  if (before.ok && before.data?.text) {
    const setRes = await rpc('clipboard.set', { text: before.data.text });
    check(setRes.ok, 'clipboard.set accepts current text');
    const after = await rpc('clipboard.get');
    check(after.ok && after.data.text === before.data.text, 'clipboard text unchanged');
  } else {
    console.log('  (clipboard is empty or non-text; skipping set test)');
  }
}

// keylogger lifecycle
r = await rpc('keylog.start', { intervalMs: 1000 });
check(r.ok, 'keylog.start');
await new Promise((res) => setTimeout(res, 1200));
r = await rpc('keylog.stop');
check(r.ok, 'keylog.stop');
r = await api('GET', `/api/agents/${agent.id}/keylogs?limit=20`, undefined, token);
check(Array.isArray(r.items), 'keylogs endpoint responds');

// large file download (chunked agent -> server)
{
  const largePath = path.resolve('data/e2e-large-download.bin');
  const large = crypto.randomBytes(3 * 1024 * 1024 + 17);
  fs.writeFileSync(largePath, large);
  const sha = crypto.createHash('sha256').update(large).digest('hex');
  r = await rpc('file.download', { path: largePath }, 60000);
  check(r.ok && r.data.artifactId, 'large file.download artifact id');
  const res = await fetch(`${base}/api/artifacts/${r.data.artifactId}/download`, { headers: { Authorization: `Bearer ${token}` } });
  const buf = Buffer.from(await res.arrayBuffer());
  check(res.ok && buf.length === large.length && crypto.createHash('sha256').update(buf).digest('hex') === sha, 'large download content and checksum match');
  await api('DELETE', `/api/artifacts/${r.data.artifactId}`, undefined, token);
  fs.unlinkSync(largePath);
}

// large file upload (chunked server -> agent)
{
  const uploadPath = path.resolve('data/e2e-large-uploaded.bin');
  const large = crypto.randomBytes(2 * 1024 * 1024 + 123);
  const uploadSource = path.resolve('data/e2e-large-upload-source.bin');
  fs.writeFileSync(uploadSource, large);
  const form2 = new FormData();
  form2.append('path', uploadPath);
  form2.append('file', new Blob([large]), 'large.bin');
  const res = await fetch(`${base}/api/agents/${agent.id}/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form2,
  });
  const text = await res.text();
  check(res.ok, 'large upload accepted: ' + text.slice(0, 160));
  const written = fs.readFileSync(uploadPath);
  check(written.length === large.length && crypto.createHash('sha256').update(written).digest('hex') === crypto.createHash('sha256').update(large).digest('hex'), 'large uploaded file content and checksum match');
  fs.unlinkSync(uploadPath);
  fs.unlinkSync(uploadSource);
}

// process kill (spawn a hidden ping and terminate it)
{
  r = await rpc('shell.exec', { shell: 'powershell', command: "Start-Process -FilePath ping.exe -ArgumentList '-n','90','127.0.0.1' -WindowStyle Hidden -PassThru | Select-Object -ExpandProperty Id" });
  const pid = Number(String(r.output || '').trim().split(/\s+/).pop());
  check(r.ok && Number.isInteger(pid) && pid > 0, 'spawned test process with pid ' + pid);
  r = await rpc('process.kill', { pid });
  check(r.ok, 'process.kill succeeded');
  await new Promise((res) => setTimeout(res, 400));
  r = await rpc('process.list');
  check(!r.data.processes.some((p) => p.pid === pid), 'killed process no longer listed');
}

// command history
r = await api('GET', `/api/agents/${agent.id}/commands?limit=50`, undefined, token);
check(r.items.length > 0 && r.items.some((c) => c.type === 'shell.exec' && c.status === 'done'), 'command history recorded');

fs.unlinkSync(srcPath);
console.log('\nALL RPC TESTS PASSED');
