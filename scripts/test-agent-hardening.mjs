// Runtime hardening checks: bounded shell output, shell timeout behavior and
// non-ASCII console output. Requires a running control plane and an online agent.
const base = process.env.AURORA_BASE || 'http://127.0.0.1:18080';

async function main() {
  const loginRes = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@aurora.local', password: 'AuroraAdmin!2025' }),
  });
  const login = await loginRes.json();
  if (!login.token) throw new Error('login failed: ' + JSON.stringify(login));
  const headers = { Authorization: 'Bearer ' + login.token, 'Content-Type': 'application/json' };
  const agents = await (await fetch(base + '/api/agents', { headers })).json();
  const agent = agents.items.find((a) => a.online);
  if (!agent) throw new Error('no online agent');

  async function rpc(type, args, timeoutMs) {
    const res = await fetch(base + '/api/agents/' + agent.id + '/rpc', {
      method: 'POST',
      headers,
      body: JSON.stringify({ type, args, timeoutMs }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + text.slice(0, 300));
    return JSON.parse(text);
  }

  let started = Date.now();
  let result = await rpc(
    'shell.exec',
    { shell: 'cmd', command: 'ping -n 15 127.0.0.1', timeoutSec: 2 },
    25_000,
  );
  const elapsed = Date.now() - started;
  console.log(
    'timeout test elapsed_ms=' + elapsed + ' ok=' + result.ok +
      ' output_tail=' + JSON.stringify((result.output || '').slice(-120)),
  );
  if (!result.output.includes('[command timed out]')) throw new Error('missing timeout marker');
  if (elapsed > 20_000) throw new Error('timeout command took too long');

  started = Date.now();
  result = await rpc(
    'shell.exec',
    { shell: 'powershell', command: "$s='x'*5000000; [Console]::Out.Write($s)", timeoutSec: 30 },
    60_000,
  );
  console.log(
    'large output test elapsed_ms=' + (Date.now() - started) + ' ok=' + result.ok +
      ' output_len=' + (result.output || '').length +
      ' truncated=' + (result.output || '').includes('[output truncated]'),
  );
  if (!result.output.includes('[output truncated]')) throw new Error('missing truncation marker');
  if (result.output.length > 4 * 1024 * 1024 + 60) throw new Error('output was not bounded');

  result = await rpc('shell.exec', { shell: 'cmd', command: 'echo 中文测试', timeoutSec: 10 }, 15_000);
  console.log('cmd non-ASCII output=' + JSON.stringify(result.output));
  if (!result.output.includes('中文测试')) throw new Error('cmd non-ASCII output was not decoded correctly');

  result = await rpc('shell.exec', { shell: 'powershell', command: "Write-Output '中文测试'", timeoutSec: 15 }, 25_000);
  console.log('powershell non-ASCII output=' + JSON.stringify(result.output));
  if (!result.output.includes('中文测试')) throw new Error('powershell non-ASCII output was not decoded correctly');

  console.log('\nRUNTIME HARDENING TESTS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
