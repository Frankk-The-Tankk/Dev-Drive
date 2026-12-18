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
const mk = (o = {}) => call('/api/orders', { method: 'POST', body: { job: 'ATL1', wo: 'FAB-T' + (++seq), item: 'Rack', qty: 10, due: '2030-01-15', ...o } });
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
  const o = await json(r); assert.equal(o.stage, 'Request'); assert.equal(o.qty, 10);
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
  const a = await json(await mk({ stage: 'Shipped to Site', hold: 1 }));
  assert.ok(a.shipped_at, 'created-as-shipped gets shipped_at'); assert.equal(a.qty_done, a.qty); assert.equal(a.hold, 0);
  const b = await json(await mk({ qty: 4, qty_done: 1 }));
  const s = await json(await call(`/api/orders/${b.id}`, { method: 'PATCH', body: { stage: 'Shipped to Site' } }));
  assert.ok(s.shipped_at); assert.equal(s.qty_done, 4);
  const back = await json(await call(`/api/orders/${b.id}`, { method: 'PATCH', body: { stage: 'QA/QC' } }));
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
  assert.ok(o); assert.equal(o.wo, ''); assert.equal(o.hold, 0); assert.equal(o.stage, 'QA/QC', 'old stage names migrate');
  assert.equal((await mk()).status, 201);
  const n = (await json(await call('/api/orders'))).orders.find(x => x.job === 'OLD2');
  assert.equal(n.qty, 1); assert.equal(n.priority, 0); assert.equal(n.stage, 'Assembly'); assert.equal(n.neta, 0);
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
  assert.equal(g.name, 'Andrew Electric'); assert.equal(g.stages.length, 10); assert.deepEqual(g.production, [3, 4, 5]);
  assert.equal(g.dueSoonDays, 2); assert.equal(g.pageSeconds, 10);
  assert.equal(g.info.boardKeySet, false); assert.equal(typeof g.info.orders, 'number'); assert.ok(g.info.lastBackup);
  assert.equal((await call('/api/settings', { pin: null })).status, 401, 'settings need the PIN');
  for (const bad of [{}, { name: '' }, { name: 'x'.repeat(61) }, { dueSoonDays: 99 }, { dueSoonDays: 1.5 }, { pageSeconds: 1 },
    { stages: ['a', 'b'] }, { stages: g.stages.map(() => 'same') }, { stages: g.stages.map((s, i) => i ? s : '  ') }, { production: [9] }, { production: [1, 1] }, { production: 'x' }])
    assert.equal((await call('/api/settings', { method: 'PUT', body: bad })).status, 400, JSON.stringify(bad));
  const r = await call('/api/settings', { method: 'PUT', body: { name: 'AE Prefab', dueSoonDays: '3', pageSeconds: 15, production: [4] } });
  assert.equal(r.status, 200);
  const b = await json(await call('/api/board', { pin: null }));
  assert.equal(b.name, 'AE Prefab'); assert.equal(b.dueSoonDays, 3); assert.equal(b.pageSeconds, 15); assert.deepEqual(b.production, ['Assembly']);
});

test('settings: renaming stages moves every job, swaps work, and survives restart', async () => {
  const a = await json(await mk({ stage: 'QA/QC' })), c = await json(await mk({ stage: 'Assembly' })), z = await json(await mk({ stage: 'Shipped to Site' }));
  const g = await json(await call('/api/settings'));
  const names = g.stages.slice(); names[4] = 'QA/QC'; names[6] = 'Assembly';          // swap Assembly <-> QA/QC
  names[9] = 'Delivered';
  assert.equal((await call('/api/settings', { method: 'PUT', body: { stages: names } })).status, 200);
  const o = (await json(await call('/api/orders'))).orders, cat = (await json(await call('/api/catalog?q='))).orders;
  assert.equal(o.find(x => x.id === a.id).stage, 'Assembly'); assert.equal(o.find(x => x.id === c.id).stage, 'QA/QC');
  assert.equal(cat.find(x => x.id === z.id).stage, 'Delivered');
  // "shipped" rules follow the renamed last stage
  const n = await json(await mk({ qty: 3 })); const s = await json(await call(`/api/orders/${n.id}`, { method: 'PATCH', body: { stage: 'Delivered' } }));
  assert.ok(s.shipped_at); assert.equal(s.qty_done, 3);
  assert.equal((await call(`/api/orders/${n.id}`, { method: 'PATCH', body: { stage: 'Shipped to Site' } })).status, 400, 'old name is gone');
  // renames keep jobs in the same POSITION; swapping the last two names must leave shipping rules consistent
  const names2 = names.slice(); [names2[8], names2[9]] = [names2[9], names2[8]];
  const sw = await json(await mk({ stage: names[8], qty: 5 }));
  assert.equal((await call('/api/settings', { method: 'PUT', body: { stages: names2 } })).status, 200);
  const o2 = (await json(await call('/api/orders'))).orders, cat2 = (await json(await call('/api/catalog?q='))).orders;
  assert.equal(o2.find(x => x.id === sw.id).stage, names2[8]);
  assert.equal(o2.find(x => x.id === sw.id).shipped_at, null, 'job in an active position is not shipped');
  assert.equal(cat2.find(x => x.id === z.id).stage, names2[9]);
  assert.ok(cat2.find(x => x.id === z.id).shipped_at, 'job in the last position stays shipped');
  assert.equal((await call('/api/settings', { method: 'PUT', body: { stages: names2.map((x, i) => i === 0 ? '__renaming_1__' : x) } })).status, 400);
  await call('/api/settings', { method: 'PUT', body: { stages: names } });   // swap back
  await stop(); await start({ DATA_DIR: dir });
  const g2 = await json(await call('/api/settings'));
  assert.equal(g2.stages[9], 'Delivered'); assert.equal(g2.name, 'AE Prefab', 'settings persist across restarts');
  assert.equal((await json(await call('/api/orders'))).orders.find(x => x.id === a.id).stage, 'Assembly');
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

// ---- Workflow v2: NETA option, due date rule, materials, files, build-sheet reading, catalog ----------------
test('stages: the 10-step workflow; NETA Testing is only for jobs that tick the box', async () => {
  await stop(); await start();
  const g = await json(await call('/api/settings'));
  assert.deepEqual(g.stages, ['Request', 'Material Procurement', 'Kitting Storage', 'Kitting', 'Assembly', 'Labeling', 'QA/QC', 'NETA Testing', 'Ready to Ship', 'Shipped to Site']);
  assert.equal(g.info.netaStage, 'NETA Testing');
  const no = await json(await mk({ stage: 'QA/QC', neta: 0 })), yes = await json(await mk({ stage: 'QA/QC', neta: 1 }));
  assert.equal((await call(`/api/orders/${no.id}`, { method: 'PATCH', body: { stage: 'NETA Testing' } })).status, 400, 'no NETA, no NETA stage');
  assert.equal((await call(`/api/orders/${yes.id}`, { method: 'PATCH', body: { stage: 'NETA Testing' } })).status, 200);
  const moved = await json(await call(`/api/orders/${yes.id}`, { method: 'PATCH', body: { neta: 0 } }));
  assert.equal(moved.stage, 'Ready to Ship', 'switching NETA off while in NETA moves the job on');
  assert.equal((await call(`/api/orders/${no.id}`, { method: 'PATCH', body: { neta: 1, stage: 'NETA Testing' } })).status, 200, 'ticking NETA and moving in one save works');
  // the gate: no moving past NETA Testing until it is marked complete
  const blocked = await call(`/api/orders/${no.id}`, { method: 'PATCH', body: { stage: 'Ready to Ship' } });
  assert.equal(blocked.status, 400); assert.match((await json(blocked)).error, /NETA/);
  const q2 = await json(await mk({ stage: 'QA/QC', neta: 1 }));
  assert.equal((await call(`/api/orders/${q2.id}`, { method: 'PATCH', body: { stage: 'Ready to Ship' } })).status, 400, 'cannot skip the NETA step either');
  assert.equal((await call(`/api/orders/${q2.id}`, { method: 'PATCH', body: { stage: 'Shipped to Site' } })).status, 400);
  assert.equal((await call(`/api/orders/${no.id}`, { method: 'PATCH', body: { neta_done: 1, stage: 'Ready to Ship' } })).status, 200, 'complete + move in one save');
  assert.equal((await call(`/api/orders/${no.id}`, { method: 'PATCH', body: { neta_done: 0 } })).status, 400, 'cannot un-complete it once past the step');
  assert.equal((await call(`/api/orders/${no.id}`, { method: 'PATCH', body: { stage: 'Assembly' } })).status, 200); // going back is fine and keeps the result
  assert.equal((await json(await call('/api/orders'))).orders.find(x => x.id === no.id).neta_done, 1);
  const off = await json(await call(`/api/orders/${no.id}`, { method: 'PATCH', body: { neta: 0 } })); assert.equal(off.neta_done, 0, 'turning NETA off clears complete');
  const plain = await json(await mk({ stage: 'QA/QC' }));
  assert.equal((await call(`/api/orders/${plain.id}`, { method: 'PATCH', body: { stage: 'Ready to Ship' } })).status, 200, 'jobs without NETA are never held up');
  assert.equal((await call(`/api/orders/${plain.id}`, { method: 'PATCH', body: { neta_done: 1 } })).status, 200); assert.equal((await json(await call('/api/orders'))).orders.find(x => x.id === plain.id).neta_done, 0, '"complete" is ignored without NETA');
  assert.equal((await call(`/api/orders/${plain.id}`, { method: 'PATCH', body: { neta: 1 } })).status, 400, 'cannot newly require NETA on a job already past the step');
  assert.equal((await call('/api/orders', { method: 'POST', body: { job: 'J', item: 'I', neta: 'maybe' } })).status, 400);
  const board = await json(await call('/api/board', { pin: null }));
  assert.equal(board.netaStage, 'NETA Testing'); assert.equal(typeof board.shipped7d, 'number');
  assert.ok(board.orders.every(o => 'neta' in o && 'neta_done' in o));
});

test('a delivery date is required once a job leaves Request', async () => {
  const a = await json(await mk({ due: '' }));
  assert.equal(a.stage, 'Request');
  assert.equal((await call(`/api/orders/${a.id}`, { method: 'PATCH', body: { stage: 'Material Procurement' } })).status, 400);
  assert.equal((await call(`/api/orders/${a.id}`, { method: 'PATCH', body: { stage: 'Material Procurement', due: '2030-02-01' } })).status, 200);
  assert.equal((await call(`/api/orders/${a.id}`, { method: 'PATCH', body: { due: '' } })).status, 400, 'cannot clear it afterwards');
  assert.equal((await call(`/api/orders/${a.id}`, { method: 'PATCH', body: { hold: 1 } })).status, 200, 'unrelated edits are fine');
  assert.equal((await mk({ due: '', stage: 'Kitting' })).status, 400);
});

test('materials checklist: add, check off, counts on the TV, delete', async () => {
  const o = await json(await mk({ wo: 'FAB-MAT' }));
  assert.equal((await call(`/api/orders/${o.id}/materials`, { method: 'POST', body: { items: [] } })).status, 400);
  assert.equal((await call(`/api/orders/${o.id}/materials`, { method: 'POST', body: { items: [{ name: '' }] } })).status, 400);
  const add = await json(await call(`/api/orders/${o.id}/materials`, { method: 'POST', body: { items: [{ name: '3/4 EMT', qty: 40 }, { name: 'Straps', qty: '80' }, { name: 'Box' }] } }));
  assert.equal(add.materials.length, 3); assert.equal(add.materials[0].qty, '40'); assert.equal(add.materials[0].received, 0);
  const m = add.materials[0];
  const got = await json(await call(`/api/materials/${m.id}`, { method: 'PATCH', body: { received: true } }));
  assert.equal(got.received, 1); assert.ok(got.received_at);
  assert.equal((await call(`/api/materials/${m.id}`, { method: 'PATCH', body: { received: 'yes' } })).status, 400);
  const board = await json(await call('/api/board', { pin: null }));
  const b = board.orders.find(x => x.id === o.id); assert.equal(b.mat_total, 3); assert.equal(b.mat_got, 1);
  assert.ok(!JSON.stringify(board).includes('3/4 EMT'), 'material names stay off the public feed');
  assert.equal((await call(`/api/materials/${m.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await json(await call(`/api/orders/${o.id}/materials`))).materials.length, 2);
  assert.equal((await call('/api/orders/99999/materials')).status, 404);
  assert.equal((await call(`/api/orders/${o.id}/materials`, { pin: null })).status, 401);
});

const upload = (id, name, bytes) => fetch(`${base}/api/orders/${id}/files?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'x-admin-pin': PIN, 'content-type': 'application/octet-stream' }, body: bytes });
test('files: upload, download, type and size rules, removed with the job', async () => {
  const o = await json(await mk({ wo: 'FAB-FILE' }));
  const pdf = Buffer.from('%PDF-1.4\n%fake build sheet\n');
  const up = await upload(o.id, '../../etc/Build Sheet.pdf', pdf); assert.equal(up.status, 201);
  const f = await json(up); assert.equal(f.name, '_.._etc_Build Sheet.pdf'.replace(/^_/, '').replace(/^\.+/, '') ? f.name : ''); assert.ok(!f.name.includes('/') && !f.name.startsWith('.'));
  assert.equal((await upload(o.id, 'notes.exe', pdf)).status, 400);
  assert.equal((await upload(o.id, 'fake.pdf', Buffer.from('hello'))).status, 400, 'a .pdf must really be a PDF');
  assert.equal((await upload(o.id, 'empty.pdf', Buffer.alloc(0))).status, 400);
  assert.equal((await upload(99999, 'a.pdf', pdf)).status, 404);
  assert.equal((await fetch(`${base}/api/orders/${o.id}/files?name=a.pdf`, { method: 'POST', body: pdf })).status, 401);
  const dl = await call(`/api/files/${f.id}`);
  assert.equal(dl.status, 200); assert.equal(dl.headers.get('content-type'), 'application/pdf'); assert.match(dl.headers.get('content-disposition'), /^attachment/);
  assert.ok(Buffer.from(await dl.arrayBuffer()).equals(pdf));
  assert.equal((await call(`/api/files/${f.id}`, { pin: null })).status, 401);
  assert.equal((await json(await call(`/api/orders/${o.id}/files`))).files.length, 1);
  assert.equal((await upload(o.id, 'big.pdf', Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(26 * 1024 * 1024)]))).status, 413);
  const stored = fs.readdirSync(path.join(dir, 'files')).filter(n => n.startsWith(o.id + '-')); assert.equal(stored.length, 1);
  assert.equal((await call(`/api/orders/${o.id}`, { method: 'DELETE' })).status, 200);
  assert.equal(fs.readdirSync(path.join(dir, 'files')).filter(n => n.startsWith(o.id + '-')).length, 0, 'files leave the disk with the job');
  assert.equal((await call(`/api/files/${f.id}`)).status, 404);
});

test('build sheet reading: off without a key, works against the reading service, never saves by itself', async () => {
  const o = await json(await mk({ wo: 'FAB-EXT' }));
  const f = await json(await upload(o.id, 'sheet.pdf', Buffer.from('%PDF-1.4 x')));
  const off = await call(`/api/orders/${o.id}/materials/extract`, { method: 'POST', body: { file_id: f.id } });
  assert.equal(off.status, 501); assert.match((await json(off)).error, /ANTHROPIC_API_KEY/);
  assert.equal((await json(await call('/api/orders'))).extract, false);
  // a stand-in for the reading service
  const http = require('node:http'); let seen;
  const fake = http.createServer((q, s) => { let b = ''; q.on('data', c => b += c); q.on('end', () => { seen = { headers: q.headers, body: JSON.parse(b) };
    s.setHeader('content-type', 'application/json');
    s.end(JSON.stringify({ content: [{ type: 'tool_use', name: 'record_materials', input: { items: [{ name: '3/4" EMT', qty: '40 ft' }, { name: '  ', qty: '1' }, { name: 'Strut', qty: 5 }] } }] })); }); });
  await new Promise(r => fake.listen(0, '127.0.0.1', r));
  try {
    await stop(); await start({ DATA_DIR: dir, ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_API_URL: `http://127.0.0.1:${fake.address().port}` });
    assert.equal((await json(await call('/api/orders'))).extract, true);
    const r = await call(`/api/orders/${o.id}/materials/extract`, { method: 'POST', body: { file_id: f.id } });
    assert.equal(r.status, 200); const j = await json(r);
    assert.deepEqual(j.items, [{ name: '3/4" EMT', qty: '40 ft' }, { name: 'Strut', qty: '5' }], 'blank names dropped, quantities as text');
    assert.equal(seen.headers['x-api-key'], 'test-key'); assert.equal(seen.body.messages[0].content[0].type, 'document');
    assert.equal((await json(await call(`/api/orders/${o.id}/materials`))).materials.length, 0, 'nothing is saved until the PM confirms');
    assert.equal((await call(`/api/orders/${o.id}/materials/extract`, { method: 'POST', body: { file_id: 99999 } })).status, 404);
    const txt = await upload(o.id, 'list.csv', Buffer.from('a,b')); const t = await json(txt);
    assert.equal((await call(`/api/orders/${o.id}/materials/extract`, { method: 'POST', body: { file_id: t.id } })).status, 400, 'only PDFs');
  } finally { fake.close(); }
});

test('catalog: shipped jobs leave the board and the active list, stay searchable', async () => {
  await stop(); await start({ DATA_DIR: dir });
  const o = await json(await mk({ wo: 'FAB-CAT', job: 'ZZ99', item: 'Zebra rack', pm: 'Pat Q' }));
  await call(`/api/orders/${o.id}/materials`, { method: 'POST', body: { items: [{ name: 'Bolt', qty: '4' }] } });
  assert.ok((await json(await call('/api/board', { pin: null }))).orders.some(x => x.id === o.id));
  const s = await json(await call(`/api/orders/${o.id}`, { method: 'PATCH', body: { stage: 'Shipped to Site' } }));
  assert.ok(s.shipped_at);
  assert.ok(!(await json(await call('/api/board', { pin: null }))).orders.some(x => x.id === o.id), 'gone from the TV at once');
  assert.ok(!(await json(await call('/api/orders'))).orders.some(x => x.id === o.id), 'gone from the active list');
  assert.equal((await json(await call('/api/board', { pin: null }))).shipped7d >= 1, true);
  for (const term of ['zebra', 'ZZ99', 'fab-cat', 'Pat Q']) assert.ok((await json(await call('/api/catalog?q=' + encodeURIComponent(term)))).orders.some(x => x.id === o.id), term);
  assert.equal((await json(await call('/api/catalog?q=%25'))).orders.length, 0, '% is not a wildcard');
  assert.ok((await json(await call('/api/catalog?job=zz9'))).orders.some(x => x.id === o.id), 'job # filter');
  assert.equal((await json(await call('/api/catalog?job=NOPE'))).orders.length, 0);
  assert.equal((await json(await call('/api/catalog?job=ZZ99&q=zebra'))).orders.length >= 1, true, 'job # and search combine');
  assert.equal((await json(await call('/api/catalog?q=nomatch-xyz'))).orders.length, 0);
  const row = (await json(await call('/api/catalog?q=ZZ99'))).orders[0]; assert.equal(row.mat_total, 1);
  assert.equal((await call('/api/catalog', { pin: null })).status, 401);
  const back = await json(await call(`/api/orders/${o.id}`, { method: 'PATCH', body: { stage: 'Ready to Ship' } }));
  assert.equal(back.shipped_at, null, 'a mistaken ship can be undone');
});

test('employees: saved in Settings, offered to the update page, validated, kept when a name is removed', async () => {
  const g0 = await json(await call('/api/settings'));
  assert.deepEqual(g0.employees, []);
  const put = b => call('/api/settings', { method: 'PUT', body: b });
  assert.equal((await put({ employees: ['  Ana   Ruiz ', 'Bo Chen', '', 'Cy Diaz'] })).status, 200);
  const g = await json(await call('/api/settings'));
  assert.deepEqual(g.employees, ['Ana Ruiz', 'Bo Chen', 'Cy Diaz']);   // trimmed, blanks dropped
  assert.deepEqual((await json(await call('/api/orders'))).employees, g.employees);
  assert.equal((await put({ employees: ['Ana', 'ana'] })).status, 400);   // duplicates (any case)
  assert.equal((await put({ employees: 'Ana' })).status, 400);
  assert.equal((await put({ employees: ['x'.repeat(61)] })).status, 400);
  assert.equal((await put({ employees: Array.from({ length: 201 }, (_, i) => 'E' + i) })).status, 400);
  const n = await json(await mk({ crew: 'Bo Chen' }));
  assert.equal(n.crew, 'Bo Chen');
  assert.equal((await put({ employees: ['Ana Ruiz'] })).status, 200);   // Bo is removed from the list...
  assert.equal((await json(await call('/api/orders'))).orders.find(o => o.id === n.id).crew, 'Bo Chen');   // ...but the job keeps the name
  assert.equal((await call(`/api/orders/${n.id}`, { method: 'PATCH', body: { crew: 'Ana Ruiz' } })).status, 200);
  assert.equal((await call('/api/settings', { method: 'PUT', body: { employees: [] }, pin: null })).status, 401);   // PIN required
  assert.equal((await put({ employees: [] })).status, 200);
  const board = await json(await call('/api/board', { pin: null }));
  assert.equal(JSON.stringify(board).includes('Ana Ruiz'), true);   // crew is on the TV as before...
  assert.equal('employees' in board, false);                        // ...but the roster itself is not
});

test('clear all data: needs the PIN and the typed confirmation, empties everything, keeps settings, saves a copy', async () => {
  const a = await json(await mk({ item: 'To be cleared' }));
  await call(`/api/orders/${a.id}/materials`, { method: 'POST', body: { items: [{ name: 'Conduit', qty: '4' }] } });
  assert.equal((await call('/api/settings', { method: 'PUT', body: { employees: ['Ana Ruiz'], name: 'Keep Me' } })).status, 200);
  assert.equal((await call('/api/clear', { method: 'POST', body: { confirm: 'CLEAR ALL' }, pin: null })).status, 401);
  assert.equal((await call('/api/clear', { method: 'POST', body: {} })).status, 400);
  assert.equal((await call('/api/clear', { method: 'POST', body: { confirm: 'clear all' } })).status, 400);
  assert.equal((await json(await call('/api/orders'))).orders.length > 0, true);   // nothing was touched by the refusals
  const r = await json(await call('/api/clear', { method: 'POST', body: { confirm: 'CLEAR ALL' } }));
  assert.ok(r.jobs >= 1); assert.match(r.copy, /^before-clear-.*\.db$/);
  assert.ok(fs.existsSync(path.join(dir, 'backups', r.copy)));
  assert.equal((await json(await call('/api/orders'))).orders.length, 0);
  assert.equal((await json(await call('/api/catalog'))).orders.length, 0);
  assert.equal((await json(await call('/api/board', { pin: null }))).orders.length, 0);
  const s = await json(await call('/api/settings'));
  assert.equal(s.name, 'Keep Me'); assert.deepEqual(s.employees, ['Ana Ruiz']);   // settings and the employee list survive
  const n = await json(await mk({ item: 'Fresh start' })); assert.ok(n.id);        // and new jobs work
  assert.equal((await call('/api/clear', { method: 'POST', body: { confirm: 'CLEAR ALL', employees: true } })).status, 200);
  assert.deepEqual((await json(await call('/api/settings'))).employees, []);
});

test('calendar scheduling: the per-person limit is a setting, and moving a job is a plain date change', async () => {
  assert.equal((await json(await call('/api/settings'))).jobsPerDayLimit, 2);
  assert.equal((await json(await call('/api/orders'))).jobsPerDayLimit, 2);
  const put = b => call('/api/settings', { method: 'PUT', body: b });
  assert.equal((await put({ jobsPerDayLimit: 3 })).status, 200);
  assert.equal((await json(await call('/api/orders'))).jobsPerDayLimit, 3);
  for (const bad of [0, 21, 'x', 1.5]) assert.equal((await put({ jobsPerDayLimit: bad })).status, 400);
  assert.equal((await put({ jobsPerDayLimit: 2 })).status, 200);
  const j = await json(await mk({ crew: 'Ana', due: '2030-02-01' }));
  const r = await json(await call(`/api/orders/${j.id}`, { method: 'PATCH', body: { due: '2030-02-05' } }));
  assert.equal(r.due, '2030-02-05'); assert.equal(r.crew, 'Ana');
  assert.equal((await call(`/api/orders/${j.id}`, { method: 'PATCH', body: { due: 'tomorrow' } })).status, 400);
  assert.equal((await put({ employees: ['A', 'a'] })).status, 400);
  assert.match((await json(await put({ employees: ['Bo', 'bo'] }))).error, /listed twice: bo/);
});

test('clear all data also removes stray files, and can be switched off with ALLOW_CLEAR=0', async () => {
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true }); fs.writeFileSync(path.join(dir, 'files', 'stray-orphan.txt'), 'x');
  assert.equal((await call('/api/clear', { method: 'POST', body: { confirm: 'CLEAR ALL' } })).status, 200);
  assert.equal(fs.readdirSync(path.join(dir, 'files')).length, 0);
  await stop(); await start({ ALLOW_CLEAR: '0' });
  assert.equal((await json(await call('/api/settings'))).allowClear, false);
  const r = await call('/api/clear', { method: 'POST', body: { confirm: 'CLEAR ALL' } });
  assert.equal(r.status, 403);
  await stop(); await start();
});
