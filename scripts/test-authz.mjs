// Authorization and tenant-isolation tests. Requires a running control plane.
import crypto from 'node:crypto';

const base = process.env.AURORA_BASE || 'http://127.0.0.1:18080';
const wsBase = base.replace(/^http/, 'ws');

async function call(method, route, body, token, expectStatus) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + route, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  if (expectStatus !== undefined) {
    if (res.status !== expectStatus) {
      throw new Error(`expected ${expectStatus} for ${method} ${route}, got ${res.status}: ${text.slice(0, 300)}`);
    }
    return data;
  }
  if (!res.ok) throw new Error(`${method} ${route} -> ${res.status}: ${text.slice(0, 300)}`);
  return data;
}

function check(cond, message) {
  if (!cond) throw new Error('CHECK FAILED: ' + message);
  console.log('  ok:', message);
}

async function login(email, password) {
  const r = await call('POST', '/api/auth/login', { email, password });
  return r.token;
}

function openOpsWs(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/api/ws/ops?token=${encodeURIComponent(token)}`);
    const events = [];
    const timer = setTimeout(() => reject(new Error('ops websocket timeout')), 5000);
    ws.onmessage = (ev) => {
      try { events.push(JSON.parse(ev.data)); } catch { /* ignore */ }
    };
    ws.onopen = () => { clearTimeout(timer); resolve({ ws, events }); };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('ops websocket failed')); };
  });
}

const suffix = crypto.randomUUID().slice(0, 8);
const password = 'TenantTest!2026';
const customerName = 'Tenant ' + suffix;
const opEmail = `operator-${suffix}@example.test`;
const viewerEmail = `viewer-${suffix}@example.test`;
const tadminEmail = `tadmin-${suffix}@example.test`;
let customer = null;
let tenantLicense = null;
const userIds = [];

try {
  const admin = await login('admin@aurora.local', 'AuroraAdmin!2025');
  console.log('global admin ready');

  // global agent + global license for cross-tenant probes
  const agents = await call('GET', '/api/agents', undefined, admin);
  const globalAgent = agents.items.find((a) => !a.customerId);
  if (!globalAgent) throw new Error('no global agent available for isolation tests');
  const allLicenses = (await call('GET', '/api/licenses', undefined, admin)).items;
  const globalLicense = allLicenses.find((l) => !l.customerId);
  if (!globalLicense) throw new Error('no global license available');

  customer = (await call('POST', '/api/customers', { name: customerName, notes: 'isolation test' }, admin)).customer;
  check(customer.id, 'customer created');

  for (const [email, role] of [[opEmail, 'operator'], [viewerEmail, 'viewer'], [tadminEmail, 'admin']]) {
    const u = (await call('POST', '/api/users', { email, password, role, customerId: customer.id }, admin)).user;
    userIds.push(u.id);
  }
  console.log('  created tenant operator, viewer and admin');

  // tenant admin
  const tadmin = await login(tadminEmail, password);
  const tCustomers = await call('GET', '/api/customers', undefined, tadmin);
  check(tCustomers.items.length === 1 && tCustomers.items[0].id === customer.id, 'tenant admin sees only its own customer');
  await call('POST', '/api/customers', { name: 'Nope', notes: '' }, tadmin, 403);
  check(true, 'tenant admin cannot create customers');

  const tUsers = await call('GET', '/api/users', undefined, tadmin);
  check(tUsers.items.every((u) => u.customerId === customer.id) && tUsers.items.length === 3, 'tenant admin sees only its tenant users');
  await call('POST', '/api/users', { email: `x-${suffix}@example.test`, password, role: 'admin', customerId: customer.id }, tadmin, 403);
  check(true, 'tenant admin cannot create another admin');
  await call('GET', '/api/audit', undefined, tadmin, 403);
  check(true, 'tenant admin cannot read the global audit log');

  const tAgents = await call('GET', '/api/agents', undefined, tadmin);
  check(tAgents.items.length === 0, 'tenant admin sees no global agents');
  await call('GET', `/api/agents/${globalAgent.id}`, undefined, tadmin, 404);
  check(true, 'tenant admin cannot read a global agent');
  await call('POST', `/api/agents/${globalAgent.id}/rpc`, { type: 'shell.exec', args: { command: 'echo nope' } }, tadmin, 404);
  check(true, 'tenant admin cannot command a global agent');
  await call('POST', '/api/builds', { name: 'cross-tenant', licenseId: globalLicense.id, serverUrl: base }, tadmin, 404);
  check(true, 'tenant admin cannot build against a global license');

  const created = await call('POST', '/api/licenses', {
    name: 'Tenant License ' + suffix, maxAgents: 5, notes: '', customerId: customer.id,
  }, tadmin);
  tenantLicense = created.license;
  check(tenantLicense.customerId === customer.id && tenantLicense.key, 'tenant admin can create a license for its own customer');
  await call('POST', '/api/licenses', {
    name: 'Bad', maxAgents: 5, notes: '', customerId: '00000000-0000-0000-0000-000000000000',
  }, tadmin, 403);
  check(true, 'tenant admin cannot create a license for another customer');

  const renamed = await call('PATCH', `/api/licenses/${tenantLicense.id}`, { name: 'Renamed ' + suffix }, tadmin);
  check(renamed.license.name === 'Renamed ' + suffix, 'tenant admin can update its own license');
  await call('POST', `/api/licenses/${tenantLicense.id}/revoke`, {}, tadmin);
  await call('POST', `/api/licenses/${tenantLicense.id}/activate`, {}, tadmin);
  check(true, 'tenant admin can revoke and reactivate its own license');

  const tBuilds = await call('GET', '/api/builds', undefined, tadmin);
  check(tBuilds.items.length === 0, 'tenant admin sees no global builds');

  // Operator event WebSockets must not leak events for global (customer-less) agents.
  {
    const globalOps = await openOpsWs(admin);
    const tenantOps = await openOpsWs(tadmin);
    try {
      const r = await call('POST', `/api/agents/${globalAgent.id}/rpc`, {
        type: 'shell.exec', args: { command: 'echo tenant-scope-check', shell: 'cmd' }, timeoutMs: 15000,
      }, admin);
      const deadline = Date.now() + 5000;
      const gotGlobal = () => globalOps.events.some((e) => e.type === 'command' && e.command?.id === r.commandId);
      while (Date.now() < deadline && !gotGlobal()) await new Promise((res) => setTimeout(res, 100));
      check(gotGlobal(), 'global admin receives command events for a global agent');
      await new Promise((res) => setTimeout(res, 600));
      const leaked = tenantOps.events.filter((e) =>
        e.agentId === globalAgent.id || e.agent?.id === globalAgent.id || e.command?.agentId === globalAgent.id);
      check(leaked.length === 0, 'tenant WebSocket receives no events for a global agent');
    } finally {
      globalOps.ws.close();
      tenantOps.ws.close();
    }
  }

  // tenant operator
  const op = await login(opEmail, password);
  const opAgents = await call('GET', '/api/agents', undefined, op);
  check(opAgents.items.length === 0, 'tenant operator sees no global agents');
  await call('POST', `/api/agents/${globalAgent.id}/rpc`, { type: 'shell.exec', args: { command: 'echo nope' } }, op, 404);
  check(true, 'tenant operator cannot command a global agent');
  await call('POST', '/api/licenses', { name: 'Nope', maxAgents: 1 }, op, 403);
  check(true, 'operator cannot create licenses');
  await call('GET', '/api/users', undefined, op, 403);
  check(true, 'operator cannot list users');
  const opLicenses = await call('GET', '/api/licenses', undefined, op);
  check(opLicenses.items.every((l) => l.customerId === customer.id && !l.key), 'operator sees only its licenses, without keys');
  await call('POST', '/api/builds', { name: 'cross-tenant', licenseId: globalLicense.id, serverUrl: base }, op, 404);
  check(true, 'tenant operator cannot build against a global license');

  // tenant viewer
  const viewer = await login(viewerEmail, password);
  await call('POST', `/api/agents/${globalAgent.id}/rpc`, { type: 'shell.exec', args: { command: 'echo nope' } }, viewer, 403);
  check(true, 'viewer cannot issue commands');
  await call('POST', '/api/builds', { name: 'viewer-build', licenseId: tenantLicense.id, serverUrl: base }, viewer, 403);
  check(true, 'viewer cannot build agents');
  const viewerAgents = await call('GET', '/api/agents', undefined, viewer);
  check(viewerAgents.items.length === 0, 'viewer sees only its tenant agents');

  // deletion guard for a license with bound agents is covered by the API service test path
  await call('DELETE', `/api/licenses/${tenantLicense.id}`, undefined, tadmin);
  tenantLicense = null;
  check(true, 'tenant admin can delete an unbound license');

  console.log('\nALL AUTHORIZATION TESTS PASSED');
} catch (err) {
  console.error('\nTEST FAILURE:', err.message);
  process.exitCode = 1;
} finally {
  // best-effort cleanup with the global admin account
  try {
    const admin = await login('admin@aurora.local', 'AuroraAdmin!2025');
    if (tenantLicense) {
      await call('DELETE', `/api/licenses/${tenantLicense.id}`, undefined, admin).catch(() => {});
    }
    for (const id of userIds) {
      await call('DELETE', `/api/users/${id}`, undefined, admin).catch(() => {});
    }
    if (customer) {
      const licenses = await call('GET', '/api/licenses', undefined, admin).catch(() => ({ items: [] }));
      for (const l of licenses.items.filter((l) => l.customerId === customer.id)) {
        await call('DELETE', `/api/licenses/${l.id}`, undefined, admin).catch(() => {});
      }
      await call('DELETE', `/api/customers/${customer.id}`, undefined, admin).catch(() => {});
    }
  } catch (e) {
    console.error('cleanup warning:', e.message);
  }
}
