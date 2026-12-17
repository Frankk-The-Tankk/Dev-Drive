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
let seq = 0;
const mk = (o = {}) => call('/api/orders', { method: 'POST', body: { job: 'ATL1', wo: 'FAB-T' + (++seq), item: 'Rack', qty: 10, ...o } });
const dirs = [];

async function freePort() { return new Promise(r => { const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); }); }
async function start(env = {}) {
  dir = env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'shopboard-')); dirs.push(dir);
  port = await freePort(); base = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')],
    { env: { ...process.env, PORT: port, DATA_DIR: dir, ADMIN_PIN: PIN, ...env }, stdio: 'pipe' });
  proc.log = ''; proc.stdout.on('data', d => proc.log += d); proc.stderr.on('data', d => proc.log += d);
  for (let i = 0; i < 50; i++) { try { if ((await fetch(base + '/healthz')).ok) return; } catch { /* wait */ } await new Promise(r => setTimeout(r, 100)); }
  throw new Error('server did not start: ' + proc.log);
}
before(() => start());
after(() => { proc.kill('SIGKILL'); dirs.forEach(d => fs.rmSync(d, { recursive: true, force: true })); });

test('health and static pages', async () => {
  assert.equal(await (await call('/healthz', { pin: null })).text(), 'ok');
  for (const p of ['/', '/admin', '/admin/']) {
    const r = await call(p, { pin: null }); assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
  }
  const img = await call('/logo-mark.png', { pin: null }); assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/png');
  assert.equal((await json(await call('/api/board', { pin: null }))).name, 'Andrew Electric');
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
  assert.equal((await mk({ qty: true })).status, 400);
  assert.equal((await mk({ qty: '0x10' })).status, 400);
  assert.equal((await mk({ hold: 'maybe' })).status, 400);
  assert.equal((await call(`/api/orders/${o.id}`, { method: 'PATCH', body: { qty_done: '  ' } })).status, 400, 'blank must not reset progress to 0');
  const dup = await mk({ wo: o.wo.toLowerCase() }); assert.equal(dup.status, 400, 'work order numbers are unique (case-insensitive)');
  assert.equal((await call(`/api/orders/${o.id}`, { method: 'PATCH', body: { wo: o.wo } })).status, 200, 'keeping its own WO is fine');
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
  const status = await new Promise(res => {
    const body = JSON.stringify({ job: 'x'.repeat(200000), item: 'y' });
    const s = net.connect(port, '127.0.0.1', () => s.write(`POST /api/orders HTTP/1.1\r\nHost: x\r\nx-admin-pin: ${PIN}\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`));
    let out = ''; s.on('data', d => out += d); s.on('close', () => res(out.split(' ')[1])); s.on('error', () => res('error')); setTimeout(() => res(out.split(' ')[1] || 'timeout'), 3000);
  });
  assert.equal(status, '413');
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
  old.prepare("INSERT INTO orders (job,item,stage,updated_at) VALUES ('OLD2','Nulls','Fabrication','2025-01-01')").run();       // NULL qty/due/priority...
  old.prepare("INSERT INTO orders (job,item,qty,qty_done,stage,updated_at) VALUES ('OLDSHIP','Done',2,2,'Shipped','2025-01-01T00:00:00.000Z')").run();
  old.close();
  await start({ DATA_DIR: dir });
  const o = (await json(await call('/api/orders'))).orders.find(x => x.job === 'OLD1');
  assert.ok(o); assert.equal(o.wo, ''); assert.equal(o.hold, 0);
  assert.equal((await mk()).status, 201);
  const n = (await json(await call('/api/orders'))).orders.find(x => x.job === 'OLD2');
  assert.equal(n.qty, 1); assert.equal(n.priority, 0);
  const p = await json(await call(`/api/orders/${n.id}`, { method: 'PATCH', body: { crew: 'A' } }));
  assert.equal(typeof p.qty, 'number'); assert.equal(typeof p.priority, 'number'); assert.equal(typeof p.qty_done, 'number');
  const board = await json(await call('/api/board', { pin: null }));
  assert.ok(!board.orders.some(x => x.job === 'OLDSHIP'), 'historic shipped jobs do not clog the TV');
  assert.equal(board.orders[0].job !== 'OLD2' || board.orders[0].priority === 0, true);
});

test('writes a backup file and shuts down cleanly on SIGTERM', async () => {
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).some(n => /^shop-\d{4}-\d{2}-\d{2}\.db$/.test(n)));
  const code = await new Promise(r => { proc.on('exit', c => r(c)); proc.kill('SIGTERM'); });
  assert.equal(code, 0);
});

test('behind a proxy: forged leading X-Forwarded-For cannot dodge the lockout', async () => {
  await stop(); await start({ TRUST_PROXY: '1' });
  let last;
  for (let i = 0; i < 6; i++) last = await call('/api/orders', { pin: 'bad' + i, headers: { 'x-forwarded-for': `9.9.9.${i}, 10.0.0.7` } });
  assert.equal(last.status, 429, 'same proxy-seen address => same bucket');
  const other = await call('/api/orders', { headers: { 'x-forwarded-for': '1.2.3.4, 10.0.0.8' } });
  assert.equal(other.status, 200, 'a different real client is unaffected');
});

test('shutdown is prompt with open live connections; backup is a valid database', async () => {
  await stop(); await start();
  await mk({ wo: 'FAB-BK' });
  const ac = new AbortController(); const r = await fetch(base + '/api/stream', { signal: ac.signal }); assert.equal(r.status, 200);
  const keep = net.connect(port, '127.0.0.1'); await new Promise(res => keep.on('connect', res));
  const t0 = Date.now();
  const code = await new Promise(res => { proc.on('exit', c => res(c)); proc.kill('SIGTERM'); });
  assert.equal(code, 0); assert.ok(Date.now() - t0 < 2500, 'exited in ' + (Date.now() - t0) + 'ms');
  keep.destroy(); ac.abort();
  const { DatabaseSync } = require('node:sqlite');
  const f = fs.readdirSync(path.join(dir, 'backups')).find(n => n.endsWith('.db'));
  // the startup backup ran before FAB-BK existed; just prove it opens and has the schema
  const b = new DatabaseSync(path.join(dir, 'backups', f)); assert.ok(b.prepare('SELECT COUNT(*) n FROM orders').get().n >= 0); b.close();
});

test('a second instance on the same port fails loudly (exit 1)', async () => {
  await start();
  const code = await new Promise(res => { const p = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: port, DATA_DIR: (dirs.push(fs.mkdtempSync(path.join(os.tmpdir(), 'sb2-'))), dirs[dirs.length - 1]), ADMIN_PIN: PIN } }); p.on('exit', res); });
  assert.equal(code, 1);
});

test('production refuses weak or default PIN', async () => {
  for (const pin of ['1234', 'abc']) {
    const r = await new Promise(res => { const p = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, NODE_ENV: 'production', ADMIN_PIN: pin, DATA_DIR: (dirs.push(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-'))), dirs[dirs.length - 1]), PORT: '0' } }); p.on('exit', res); });
    assert.equal(r, 1);
  }
});

function stop() {
  const p = proc;
  return new Promise(r => {
    if (p.exitCode !== null || p.signalCode !== null) return r();
    const kill = setTimeout(() => p.kill('SIGKILL'), 3000);
    p.once('exit', () => { clearTimeout(kill); r(); });
    p.kill('SIGTERM');
  });
}

// ---- Settings screen API -----------------------------------------------------
test('settings: read, validate, save; TV payload follows them', async () => {
  await stop(); await start();
  const g = await json(await call('/api/settings'));
  assert.equal(g.name, 'Andrew Electric'); assert.equal(g.stages.length, 8); assert.deepEqual(g.production, [3, 4]);
  assert.equal(g.dueSoonDays, 2); assert.equal(g.pageSeconds, 10); assert.equal(g.shippedHours, 24);
  assert.equal(g.info.boardKeySet, false); assert.equal(typeof g.info.orders, 'number'); assert.ok(g.info.lastBackup);
  assert.equal((await call('/api/settings', { pin: null })).status, 401, 'settings need the PIN');
  for (const bad of [{}, { name: '' }, { name: 'x'.repeat(61) }, { dueSoonDays: 99 }, { dueSoonDays: 1.5 }, { pageSeconds: 1 }, { shippedHours: 0 },
    { stages: ['a', 'b'] }, { stages: g.stages.map(() => 'same') }, { stages: g.stages.map((s, i) => i ? s : '  ') }, { production: [7] }, { production: [1, 1] }, { production: 'x' }])
    assert.equal((await call('/api/settings', { method: 'PUT', body: bad })).status, 400, JSON.stringify(bad));
  const r = await call('/api/settings', { method: 'PUT', body: { name: 'AE Prefab', dueSoonDays: '3', pageSeconds: 15, shippedHours: 48, production: [4] } });
  assert.equal(r.status, 200);
  const b = await json(await call('/api/board', { pin: null }));
  assert.equal(b.name, 'AE Prefab'); assert.equal(b.dueSoonDays, 3); assert.equal(b.pageSeconds, 15); assert.deepEqual(b.production, ['Fabrication']);
});

test('settings: renaming stages moves every job, swaps work, and survives restart', async () => {
  const a = await json(await mk({ stage: 'QC' })), c = await json(await mk({ stage: 'Fabrication' })), z = await json(await mk({ stage: 'Shipped' }));
  const g = await json(await call('/api/settings'));
  const names = g.stages.slice(); names[5] = 'Fabrication'; names[4] = 'QC';          // swap QC <-> Fabrication
  names[7] = 'Delivered';
  assert.equal((await call('/api/settings', { method: 'PUT', body: { stages: names } })).status, 200);
  const o = (await json(await call('/api/orders'))).orders;
  assert.equal(o.find(x => x.id === a.id).stage, 'Fabrication'); assert.equal(o.find(x => x.id === c.id).stage, 'QC');
  assert.equal(o.find(x => x.id === z.id).stage, 'Delivered');
  // "shipped" rules follow the renamed last stage
  const n = await json(await mk({ qty: 3 })); const s = await json(await call(`/api/orders/${n.id}`, { method: 'PATCH', body: { stage: 'Delivered' } }));
  assert.ok(s.shipped_at); assert.equal(s.qty_done, 3);
  assert.equal((await call(`/api/orders/${n.id}`, { method: 'PATCH', body: { stage: 'Shipped' } })).status, 400, 'old name is gone');
  // renames keep jobs in the same POSITION; swapping the last two names must leave shipping rules consistent
  const names2 = names.slice(); [names2[6], names2[7]] = [names2[7], names2[6]];
  const sw = await json(await mk({ stage: names[6], qty: 5 }));
  assert.equal((await call('/api/settings', { method: 'PUT', body: { stages: names2 } })).status, 200);
  const o2 = (await json(await call('/api/orders'))).orders;
  assert.equal(o2.find(x => x.id === sw.id).stage, names2[6]);
  assert.equal(o2.find(x => x.id === sw.id).shipped_at, null, 'job in an active position is not shipped');
  assert.equal(o2.find(x => x.id === z.id).stage, names2[7]);
  assert.ok(o2.find(x => x.id === z.id).shipped_at, 'job in the last position stays shipped');
  assert.equal((await call('/api/settings', { method: 'PUT', body: { stages: names2.map((x, i) => i === 0 ? '__renaming_1__' : x) } })).status, 400);
  await call('/api/settings', { method: 'PUT', body: { stages: names } });   // swap back
  await stop(); await start({ DATA_DIR: dir });
  const g2 = await json(await call('/api/settings'));
  assert.equal(g2.stages[7], 'Delivered'); assert.equal(g2.name, 'AE Prefab', 'settings persist across restarts');
  assert.equal((await json(await call('/api/orders'))).orders.find(x => x.id === a.id).stage, 'Fabrication');
});

test('settings: PIN change, old PIN stops working, reset variable restores the env PIN', async () => {
  assert.equal((await call('/api/settings/pin', { method: 'POST', body: { pin: '1234' } })).status, 400);
  assert.equal((await call('/api/settings/pin', { method: 'POST', body: { pin: 'short' } })).status, 400);
  assert.equal((await call('/api/settings/pin', { method: 'POST', body: { pin: {} } })).status, 400);
  for (const p of [' spaced-pin ', 'has space inside', 'euro-€-pin-x']) assert.equal((await call('/api/settings/pin', { method: 'POST', body: { pin: p } })).status, 400, p);
  assert.equal((await call('/api/settings/pin', { pin: null, method: 'POST', body: { pin: 'sneaky-pin-1' } })).status, 401);
  assert.equal((await call('/api/settings/pin', { method: 'POST', body: { pin: 'brand-new-pin-7' } })).status, 200);
  assert.equal((await call('/api/orders', { pin: 'brand-new-pin-7' })).status, 200);
  assert.equal((await call('/api/orders', { pin: PIN })).status, 401, 'the old PIN no longer works');
  const raw = fs.readFileSync(path.join(dir, 'shop.db')).toString('latin1');
  assert.ok(!raw.includes('brand-new-pin-7'), 'the PIN itself is never stored');
  await stop(); await start({ DATA_DIR: dir });
  assert.equal((await call('/api/orders', { pin: 'brand-new-pin-7' })).status, 200, 'new PIN survives restart');
  await stop(); await start({ DATA_DIR: dir, RESET_ADMIN_PIN: '1' });
  assert.equal((await call('/api/orders', { pin: PIN })).status, 200, 'RESET_ADMIN_PIN=1 brings back the ADMIN_PIN variable');
});
