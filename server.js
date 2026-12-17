'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const ADMIN_PIN = process.env.ADMIN_PIN || '1234'; // CHANGE in production
const BOARD_NAME = process.env.BOARD_NAME || 'Prefabrication';
const BOARD_KEY = process.env.BOARD_KEY || '';     // optional: require ?key=... on the TV board
// Production stages, in order. Override with STAGES="A,B,C"
const STAGES = (process.env.STAGES || 'Fab Request,Procurement,Material Staging,Cutting & Prep,Fabrication,QC,Packaging & Staging,Shipped').split(',').map(s => s.trim());
const DONE = STAGES[STAGES.length - 1];

if (process.env.NODE_ENV === 'production' && ADMIN_PIN === '1234') {
  console.error('Refusing to start: set a real ADMIN_PIN environment variable.');
  process.exit(1);
}
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'shop.db'));
db.exec(`
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job TEXT NOT NULL,          -- job number / project (e.g. ATL16)
  wo TEXT DEFAULT '',         -- work order number (e.g. FAB-0024)
  crew TEXT DEFAULT '',       -- assigned crew
  budget_hours REAL DEFAULT 0,
  actual_hours REAL DEFAULT 0,
  hold INTEGER DEFAULT 0,     -- 1 = on hold / awaiting material
  jobsite TEXT DEFAULT '',    -- delivery location
  item TEXT NOT NULL,         -- what we're building (e.g. "Bathroom pods", "Pipe spools")
  qty INTEGER DEFAULT 1,
  qty_done INTEGER DEFAULT 0,
  stage TEXT NOT NULL,
  due TEXT DEFAULT '',        -- YYYY-MM-DD
  priority INTEGER DEFAULT 0, -- 1 = rush
  next_step TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  updated_at TEXT NOT NULL,
  shipped_at TEXT
);`);

const now = () => new Date().toISOString();
const FIELDS = ['job', 'wo', 'crew', 'budget_hours', 'actual_hours', 'hold', 'jobsite', 'item', 'qty', 'qty_done', 'stage', 'due', 'priority', 'next_step', 'notes'];

function clean(body, partial) {
  const o = {};
  for (const f of FIELDS) {
    if (body[f] === undefined) continue;
    let v = body[f];
    if (['qty', 'qty_done', 'priority', 'hold'].includes(f)) v = Math.max(0, parseInt(v, 10) || 0);
    else if (['budget_hours', 'actual_hours'].includes(f)) v = Math.max(0, parseFloat(v) || 0);
    else v = String(v).slice(0, 500);
    o[f] = v;
  }
  if (o.stage && !STAGES.includes(o.stage)) throw new Error('Unknown stage');
  if (!partial && (!o.job || !o.item)) throw new Error('job and item are required');
  if (!partial && !o.stage) o.stage = STAGES[0];
  return o;
}

// Nightly backup: consistent copy of the DB into DATA_DIR/backups, keeping the newest 14.
function backup() {
  try {
    const dir = path.join(DATA_DIR, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `shop-${new Date().toISOString().slice(0, 10)}.db`);
    if (!fs.existsSync(f)) db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`);
    fs.readdirSync(dir).filter(n => n.endsWith('.db')).sort().slice(0, -14).forEach(n => fs.unlinkSync(path.join(dir, n)));
  } catch (e) { console.error('backup failed:', e.message); }
}
backup();
setInterval(backup, 6 * 3600e3).unref();

const clients = new Set();
const broadcast = () => { for (const r of clients) r.write('data: changed\n\n'); };
setInterval(() => { for (const r of clients) r.write(': ping\n\n'); }, 25000).unref();

const q = {
  all: () => db.prepare('SELECT * FROM orders ORDER BY id DESC').all(),
  get: id => db.prepare('SELECT * FROM orders WHERE id=?').get(id),
  board: () => db.prepare(`SELECT * FROM orders
      WHERE shipped_at IS NULL OR shipped_at > ? 
      ORDER BY priority DESC, CASE WHEN due='' THEN 1 ELSE 0 END, due, id`)
      .all(new Date(Date.now() - 24 * 3600e3).toISOString()),
};

function insert(o) {
  const cols = Object.keys(o).concat('updated_at');
  const vals = Object.values(o).concat(now());
  const r = db.prepare(`INSERT INTO orders (${cols}) VALUES (${cols.map(() => '?')})`).run(...vals);
  broadcast();
  return q.get(Number(r.lastInsertRowid));
}
function update(id, o) {
  const cur = q.get(id);
  if (!cur) return null;
  const sets = { ...o, updated_at: now() };
  if (o.stage === DONE && !cur.shipped_at) { sets.shipped_at = now(); sets.qty_done = cur.qty; }
  if (o.stage && o.stage !== DONE) sets.shipped_at = null;
  const keys = Object.keys(sets);
  db.prepare(`UPDATE orders SET ${keys.map(k => k + '=?')} WHERE id=?`).run(...keys.map(k => sets[k]), id);
  broadcast();
  return q.get(id);
}

if (process.env.SEED === '1' && !db.prepare('SELECT 1 FROM orders').get()) {
  const d = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  [
    ['ATL16', 'FAB-0024', 'Ductbank frames', 30, 18, 'Fabrication', d(3), 1, 'Shop Crew 2', 80, 56, 0, 'Finish welds, then QC'],
    ['ATL18', 'FAB-0025', 'Conduit racks', 12, 0, 'Material Staging', d(6), 0, 'Shop Crew 1', 40, 0, 0, 'Allocate material'],
    ['ATL16', 'FAB-0026', 'Strut assemblies', 48, 10, 'Cutting & Prep', d(2), 0, 'Shop Crew 3', 60, 20, 0, 'Finish cutting'],
    ['ATL20', 'FAB-0027', 'Equipment racks', 10, 6, 'Fabrication', d(-1), 0, 'Shop Crew 2', 50, 55, 0, 'OVERDUE: add crew'],
    ['ATL18', 'FAB-0028', 'Panel assemblies', 8, 8, 'QC', d(1), 0, 'QC', 10, 6, 0, 'Inspect and sign off'],
    ['ATL22', 'FAB-0029', 'Hanger assemblies', 40, 40, 'Packaging & Staging', d(0), 1, 'Shipping', 16, 12, 0, 'Load truck by 2pm'],
    ['ATL22', 'FAB-0030', 'Conduit bends', 36, 0, 'Procurement', d(8), 0, '', 30, 0, 1, 'Awaiting conduit delivery'],
  ].forEach(([job, wo, item, qty, qty_done, stage, due, priority, crew, budget_hours, actual_hours, hold, next_step]) =>
    insert({ job, wo, item, qty, qty_done, stage, due, priority, crew, budget_hours, actual_hours, hold, next_step, notes: '' }));
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const eq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const readBody = req => new Promise((ok, bad) => {
  let s = '';
  req.on('data', c => { s += c; if (s.length > 1e5) { req.destroy(); bad(new Error('too large')); } });
  req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch { bad(new Error('bad json')); } });
});

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (p === '/healthz') return send(res, 200, 'ok', 'text/plain');

    if (p === '/api/stream') {
      if (BOARD_KEY && !eq(url.searchParams.get('key') || '', BOARD_KEY)) return send(res, 401, { error: 'key required' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('retry: 3000\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }

    if (p === '/api/board' && req.method === 'GET') {
      if (BOARD_KEY && !eq(url.searchParams.get('key') || '', BOARD_KEY)) return send(res, 401, { error: 'key required' });
      return send(res, 200, { name: BOARD_NAME, stages: STAGES, orders: q.board(), now: now() });
    }

    if (p.startsWith('/api/')) {
      if (!eq(String(req.headers['x-admin-pin'] || ''), ADMIN_PIN)) return send(res, 401, { error: 'Wrong PIN' });
      if (p === '/api/orders' && req.method === 'GET') return send(res, 200, { stages: STAGES, orders: q.all() });
      if (p === '/api/export.csv') {
        const rows = q.all(), cols = Object.keys(rows[0] || { id: 0 });
        const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
        return send(res, 200, [cols.join(','), ...rows.map(r => cols.map(c => cell(r[c])).join(','))].join('\n'), 'text/csv');
      }
      if (p === '/api/orders' && req.method === 'POST') return send(res, 201, insert(clean(await readBody(req), false)));
      const m = p.match(/^\/api\/orders\/(\d+)$/);
      if (m && req.method === 'PATCH') {
        const r = update(+m[1], clean(await readBody(req), true));
        return r ? send(res, 200, r) : send(res, 404, { error: 'not found' });
      }
      if (m && req.method === 'DELETE') { db.prepare('DELETE FROM orders WHERE id=?').run(+m[1]); broadcast(); return send(res, 200, { ok: true }); }
      return send(res, 404, { error: 'not found' });
    }

    const file = { '/': 'board.html', '/admin': 'admin.html' }[p];
    if (file) return send(res, 200, fs.readFileSync(path.join(__dirname, 'public', file)), MIME['.html']);
    return send(res, 404, 'Not found', 'text/plain');
  } catch (e) {
    send(res, 400, { error: e.message });
  }
}).listen(PORT, () => console.log(`Shop board on :${PORT}  (TV: /  Admin: /admin)` + (ADMIN_PIN === '1234' ? '  WARNING: default ADMIN_PIN' : '')));
