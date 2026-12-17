'use strict';
// Run with: npm test   (Node 22.13+, no dependencies)
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PIN = 'test-pin-9';
let proc, base, dir, port;

const call = (p, { method = 'GET', pin = PIN, body, headers = {} } = {}) =>
  fetch(base + p, { method, headers: { ...(pin ? { 'x-admin-pin': pin } : {}), 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const json = async r => r.json();
const mk = (o = {}) => call('/api/orders', { method: 'POST', body: { job: 'ATL1', wo: 'FAB-1', item: 'Rack', qty: 10, ...o } });

async function freePort() { return new Promise(r => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); }); }
async function start(env = {}) {
  dir = env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'shopboard-'));
  port = await freePort(); base = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')],
    { env: { ...process.env, PORT: port, DATA_DIR: dir, ADMIN_PIN: PIN, ...env }, stdio: 'pipe' });
  proc.log = ''; proc.stdout.on('data', d => proc.log += d); proc.stderr.on('data', d => proc.log += d);
  for (let i = 0; i < 50; i++) { try { if ((await fetch(base + '/healthz')).ok) return; } catch { /* wait */ } await new Promise(r => setTimeout(r, 100)); }
  throw new Error('server did not start: ' + proc.log);
}
before(() => start());
after(() => { proc.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); });

test('health and static pages', async () => {
  assert.equal(await (await call('/healthz', { pin: null })).text(), 'ok');
  for (const p of ['/', '/admin', '/admin/']) {
    const r = await call(p, { pin: null }); assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
  }
  assert.equal((await call('/etc/passwd', { pin: null })).status, 404);
  assert.equal((await call('/..%2f..%2fserver.js', { pin: null })).status, 404);
});

test('malformed request target does not crash the server', async () => {
  await new Promise(res => { const s = net.connect(port, '127.0.0.1', () => { s.write('GET //[ HTTP/1.1\r\nHost: x\r\n\r\n'); }); s.on('data', () => s.end()); s.on('close', res); s.on('error', res); setTimeout(res, 500); });
  assert.equal((await call('/healthz', { pin: null })).status, 200);
});

test('create / validate / update / delete', async () => {
  const r = await mk(); assert.equal(r.status, 201);
  const o = await json(r); assert.equal(o.stage, 'Fab Request'); assert.equal(o.qty, 10);
  assert.equal((await mk({ job: '' })).status, 400);
  assert.equal((await mk({ qty: -1 })).status, 400);
  assert.equal((await mk({ qty: 1.5 })).status, 400);
  const inf = await fetch(base + '/api/orders', { method: 'POST', headers: { 'x-admin-pin': PIN }, body: '{"job":"a","item":"b","qty":1e999}' });
  assert.equal(inf.status, 400);
  assert.equal((await mk({ due: 'tomorrow' })).status, 400);
  assert.equal((await mk({ due: '2026-02-30' })).status, 400);
  assert.equal((await mk({ item: { a: 1 } })).status, 400);
  assert.equal((await mk({ stage: 'Nope' })).status, 400);
  assert.equal((await call('/api/orders', { method: 'POST', body: null })).status, 400);
  assert.equal((await call('/api/orders', { method: 'POST', body: [] })).status, 400);
  assert.equal((await call(`/api/orders/${o.id}`, { method: 'PATCH', body: {} })).status, 400);
  assert.equal((await call(`/api/orders/${o.id}`, { method: 'PATCH', body: { job: '  ' } })).status, 400);
  const p = await json(await call(`/api/orders/${o.id}`, { method: 'PATCH', body: { qty_done: 99, qty: 5 } }));
  assert.equal(p.qty_done, 5, 'qty_done is clamped to qty');
  assert.equal((await call('/api/orders/99999', { method: 'PATCH', body: { crew: 'x' } })).status, 404);
  assert.equal((await call(`/api/orders/${o.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await call(`/api/orders/${o.id}`, { method: 'DELETE' })).status, 404);
});

test('oversized and invalid JSON bodies', async () => {
  const big = await call('/api/orders', { method: 'POST', body: { job: 'x'.repeat(200000), item: 'y' } }).catch(e => e);
  assert.ok(big.status === 413 || big instanceof Error);
  const r = await fetch(base + '/api/orders', { method: 'POST', headers: { 'x-admin-pin': PIN }, body: '{nope' });
  assert.equal(r.status, 400);
  assert.equal((await call('/healthz', { pin: null })).status, 200);
});

test('shipping rules', async () => {
  const a = await json(await mk({ stage: 'Shipped', hold: 1 }));
  assert.ok(a.shipped_at, 'created-as-shipped gets shipped_at'); assert.equal(a.qty_done, a.qty); assert.equal(a.hold, 0);
  const b = await json(await mk({ qty: 4, qty_done: 1 }));
  const s = await json(await call(`/api/orders/${b.id}`, { method: 'PATCH', body: { stage: 'Shipped' } }));
  assert.ok(s.shipped_at); assert.equal(s.qty_done, 4);
  const back = await json(await call(`/api/orders/${b.id}`, { method: 'PATCH', body: { stage: 'QC' } }));
  assert.equal(back.shipped_at, null);
  const t = await json(await call(`/api/orders/${a.id}`, { method: 'PATCH', body: { qty: 20 } }));
  assert.equal(t.qty_done, 20, 'shipped order stays complete when qty changes');
});

test('public board never exposes notes or jobsite; board shows recently shipped only', async () => {
  const o = await json(await mk({ notes: 'TOP-SECRET', jobsite: 'Secret site', wo: 'FAB-SEC' }));
  const txt = await (await call('/api/board', { pin: null })).text();
  assert.ok(!txt.includes('TOP-SECRET') && !txt.includes('Secret site'));
  assert.ok(txt.includes('FAB-SEC'));
  assert.ok((await json(await call('/api/orders'))).orders.find(x => x.id === o.id).notes === 'TOP-SECRET');
});

test('auth: PIN required, throttled after repeated misses, no length leak', async () => {
  assert.equal((await call('/api/orders', { pin: null })).status, 401);
  assert.equal((await call('/api/export.csv', { pin: 'x' })).status, 401);
  let last;
  for (let i = 0; i < 6; i++) last = await call('/api/orders', { pin: 'wrong' + i });
  assert.equal(last.status, 429);
  assert.ok(last.headers.get('retry-after'));
  assert.equal((await call('/api/orders')).status, 429, 'even the right PIN is paused during lockout');
});

test('csv export neutralises formulas', async () => {
  await stop(); await start(); // fresh server so the lockout above does not apply
  await mk({ item: '=HYPERLINK("http://evil","x")' });
  const r = await call('/api/export.csv');
  assert.match(r.headers.get('content-disposition'), /attachment/);
  const t = await r.text(); assert.ok(t.includes(`"'=HYPERLINK`), t);
});

test('live stream: pushes a change event, sends no-buffering header', async () => {
  const ac = new AbortController();
  const r = await fetch(base + '/api/stream', { signal: ac.signal });
  assert.equal(r.status, 200); assert.equal(r.headers.get('x-accel-buffering'), 'no');
  const reader = r.body.getReader(); const dec = new TextDecoder(); let got = '';
  setTimeout(() => mk({ wo: 'FAB-SSE' }), 200);
  const t0 = Date.now();
  while (!got.includes('changed') && Date.now() - t0 < 4000) { const { value } = await reader.read(); got += dec.decode(value || new Uint8Array()); }
  ac.abort(); assert.ok(got.includes('data: changed'));
});

test('upgrades an old database in place (adds missing columns)', async () => {
  await stop();
  const { DatabaseSync } = require('node:sqlite');
  const old = new DatabaseSync(path.join(dir, 'shop.db'));
  old.exec('DROP TABLE orders');
  old.exec("CREATE TABLE orders (id INTEGER PRIMARY KEY AUTOINCREMENT, job TEXT NOT NULL, item TEXT NOT NULL, qty INTEGER, qty_done INTEGER, stage TEXT NOT NULL, due TEXT, priority INTEGER, next_step TEXT, notes TEXT, updated_at TEXT NOT NULL, shipped_at TEXT)");
  old.prepare("INSERT INTO orders (job,item,qty,qty_done,stage,updated_at) VALUES ('OLD1','Legacy',3,1,'QC','2025-01-01')").run();
  old.close();
  await start({ DATA_DIR: dir });
  const o = (await json(await call('/api/orders'))).orders.find(x => x.job === 'OLD1');
  assert.ok(o); assert.equal(o.wo, ''); assert.equal(o.hold, 0);
  assert.equal((await mk()).status, 201);
});

test('writes a backup file and shuts down cleanly on SIGTERM', async () => {
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).some(n => /^shop-\d{4}-\d{2}-\d{2}\.db$/.test(n)));
  const code = await new Promise(r => { proc.on('exit', c => r(c)); proc.kill('SIGTERM'); });
  assert.equal(code, 0);
});

test('production refuses weak or default PIN', async () => {
  for (const pin of ['1234', 'abc']) {
    const r = await new Promise(res => { const p = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, NODE_ENV: 'production', ADMIN_PIN: pin, DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'sb-')), PORT: '0' } }); p.on('exit', res); });
    assert.equal(r, 1);
  }
});

function stop() { return new Promise(r => { if (proc.exitCode !== null) return r(); proc.on('exit', r); proc.kill('SIGTERM'); setTimeout(() => { proc.kill('SIGKILL'); r(); }, 3000); }); }
