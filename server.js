'use strict';
// Shop Board – prefab production tracker. Zero npm dependencies; Node >= 22.13.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const log = (level, msg, extra) =>
  console[level === 'error' ? 'error' : 'log'](`${new Date().toISOString()} ${level.toUpperCase()} ${msg}${extra ? ' ' + extra : ''}`);

// ---- Runtime checks -------------------------------------------------------
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 13)) {
  log('error', `Node ${process.versions.node} is too old. Shop Board needs Node 22.13 or newer (built-in SQLite).`);
  process.exit(1);
}
const { DatabaseSync } = require('node:sqlite');

// ---- Configuration --------------------------------------------------------
const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const ADMIN_PIN = process.env.ADMIN_PIN || '1234';
const BOARD_KEY = process.env.BOARD_KEY || '';
const BOARD_NAME = process.env.BOARD_NAME || 'Andrew Electric';
const TRUST_PROXY = process.env.TRUST_PROXY === '1'; // behind a reverse proxy: use X-Forwarded-For for client IPs
const ALLOW_CLEAR = process.env.ALLOW_CLEAR !== '0';                // IT can switch the "Clear all data" button off on a live shop with ALLOW_CLEAR=0
const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY || '';           // optional: lets the app read material lists out of build-sheet PDFs
const ANTHROPIC_URL = (process.env.ANTHROPIC_API_URL || 'https://api.anthropic.com').replace(/\/+$/, '');
const EXTRACT_MODEL = process.env.EXTRACT_MODEL || 'claude-sonnet-5-5';
const DEFAULT_STAGES = ['Request', 'Material Procurement', 'Kitting Storage', 'Kitting', 'Assembly', 'Labeling', 'QA/QC', 'NETA Testing', 'Ready to Ship', 'Shipped to Site'];
const ENV_STAGES = (process.env.STAGES || DEFAULT_STAGES.join(','))
  .split(',').map(s => s.trim()).filter(Boolean);
// Stage names used by earlier versions -> where those jobs belong now
const LEGACY_STAGE = { 'Fab Request': 'Request', 'Procurement': 'Material Procurement', 'Material Staging': 'Kitting Storage', 'Cutting & Prep': 'Kitting',
  'Fabrication': 'Assembly', 'QC': 'QA/QC', 'Packaging & Staging': 'Ready to Ship', 'Shipped': 'Shipped to Site' };
const NETA_IDX = ENV_STAGES.indexOf('NETA Testing');   // position of the optional stage (-1 = feature off); renaming it later keeps the position
const FILES_DIR = path.join(DATA_DIR, 'files');
let STAGES = ENV_STAGES.slice();          // may be replaced by saved settings (renames) once the database is open
let DONE = STAGES[STAGES.length - 1];
const PROD = process.env.NODE_ENV === 'production';
const MAX_FILE = 25 * 1024 * 1024;

if (ENV_STAGES.length < 2) { log('error', 'STAGES needs at least two stages.'); process.exit(1); }
if (PROD && (ADMIN_PIN === '1234' || ADMIN_PIN.length < 6)) {
  log('error', 'Refusing to start: in production set ADMIN_PIN to something other than 1234, at least 6 characters.');
  process.exit(1);
}

// ---- Database -------------------------------------------------------------
let db;
try {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.accessSync(DATA_DIR, fs.constants.R_OK | fs.constants.W_OK);
  db = new DatabaseSync(path.join(DATA_DIR, 'shop.db'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
} catch (e) {
  log('error', `Cannot open database in DATA_DIR="${DATA_DIR}": ${e.message}. Check the folder exists, is writable by this user, and shop.db is not corrupt (restore from DATA_DIR/backups).`);
  process.exit(1);
}

// ---- Settings (edited on the update page, stored in the database) ---------
db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
const getSet = k => { const r = db.prepare('SELECT value FROM settings WHERE key=?').get(k); try { return r ? JSON.parse(r.value) : undefined; } catch { return undefined; } };
const putSet = (k, v) => db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, JSON.stringify(v));
if (process.env.RESET_ADMIN_PIN === '1') { db.prepare("DELETE FROM settings WHERE key='pin_hash'").run(); log('warn', 'RESET_ADMIN_PIN=1: the PIN saved on the update page was removed; ADMIN_PIN is in effect again. Unset RESET_ADMIN_PIN now.'); }
{
  const saved = getSet('stages');
  if (Array.isArray(saved) && saved.length !== ENV_STAGES.length) {
    log('warn', 'Saved stage names from an earlier version do not match the current stage list and were discarded.');
    db.prepare("DELETE FROM settings WHERE key IN ('stages','production')").run();
  } else if (Array.isArray(saved) && saved.every(x => typeof x === 'string' && x)) { if (saved.join('|') !== STAGES.join('|')) log('warn', 'Stage names saved on the Settings screen are in use instead of the STAGES variable.'); STAGES = saved; DONE = STAGES[STAGES.length - 1]; }
}
const SET = {
  name: getSet('name') || BOARD_NAME,
  dueSoonDays: getSet('dueSoonDays') ?? 2,
  pageSeconds: getSet('pageSeconds') ?? 10,
  jobsPerDayLimit: getSet('jobsPerDayLimit') ?? 2,   // the Calendar warns when one person has this many jobs due on the same day
  employees: Array.isArray(getSet('employees')) ? getSet('employees') : [],   // the names offered in each job's "Assigned to" dropdown
  production: getSet('production') || ['Kitting', 'Assembly', 'Labeling'].map(n => STAGES.indexOf(n)).filter(i => i >= 0),
};
let PIN_HASH = getSet('pin_hash') || null;
const hashPin = pin => { const salt = crypto.randomBytes(16); return salt.toString('hex') + ':' + crypto.scryptSync(pin, salt, 32).toString('hex'); };
const checkPinHash = (pin, stored) => { try { const [s, h] = stored.split(':'); return crypto.timingSafeEqual(crypto.scryptSync(pin, Buffer.from(s, 'hex'), 32), Buffer.from(h, 'hex')); } catch { return false; } };
const verified = new Set();                // sha256 of PINs already proven good (scrypt is slow; tablets poll every few seconds)
const pinOk = pin => {
  const d = crypto.createHash('sha256').update(pin).digest('hex');
  if (PIN_HASH) { if (verified.has(d)) return true; if (!checkPinHash(pin, PIN_HASH)) return false; verified.add(d); return true; }
  return eq(pin, ADMIN_PIN);
};

// Every column the app needs. Missing ones are added automatically so an older shop.db upgrades in place.
const COLUMNS = [
  ['job', "TEXT NOT NULL DEFAULT ''"],
  ['wo', "TEXT NOT NULL DEFAULT ''"],
  ['crew', "TEXT NOT NULL DEFAULT ''"],
  ['budget_hours', 'REAL NOT NULL DEFAULT 0'],
  ['actual_hours', 'REAL NOT NULL DEFAULT 0'],
  ['hold', 'INTEGER NOT NULL DEFAULT 0'],
  ['jobsite', "TEXT NOT NULL DEFAULT ''"],
  ['item', "TEXT NOT NULL DEFAULT ''"],
  ['qty', 'INTEGER NOT NULL DEFAULT 1'],
  ['qty_done', 'INTEGER NOT NULL DEFAULT 0'],
  ['stage', "TEXT NOT NULL DEFAULT ''"],
  ['due', "TEXT NOT NULL DEFAULT ''"],
  ['priority', 'INTEGER NOT NULL DEFAULT 0'],
  ['next_step', "TEXT NOT NULL DEFAULT ''"],
  ['notes', "TEXT NOT NULL DEFAULT ''"],
  ['updated_at', "TEXT NOT NULL DEFAULT ''"],
  ['shipped_at', 'TEXT'],
  ['neta', 'INTEGER NOT NULL DEFAULT 0'],
  ['neta_done', 'INTEGER NOT NULL DEFAULT 0'],
  ['pm', "TEXT NOT NULL DEFAULT ''"],
];
if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='orders'").get()) {
  db.exec(`CREATE TABLE orders (id INTEGER PRIMARY KEY AUTOINCREMENT, ${COLUMNS.map(([n, d]) => `${n} ${d}`).join(', ')})`);
} else {
  const have = new Set(db.prepare('PRAGMA table_info(orders)').all().map(c => c.name));
  for (const [name, ddl] of COLUMNS) {
    if (!have.has(name)) { db.exec(`ALTER TABLE orders ADD COLUMN ${name} ${ddl}`); log('info', `migrated: added column ${name}`); }
  }
}

// Backfill rows written by older versions (NULLs, missing ship dates) so every row obeys today's rules.
db.prepare(`UPDATE orders SET job=COALESCE(job,''), item=COALESCE(item,''), stage=COALESCE(stage,''), qty=COALESCE(qty,1), qty_done=COALESCE(qty_done,0),
  priority=COALESCE(priority,0), hold=COALESCE(hold,0), budget_hours=COALESCE(budget_hours,0), actual_hours=COALESCE(actual_hours,0),
  due=COALESCE(due,''), next_step=COALESCE(next_step,''), notes=COALESCE(notes,''), wo=COALESCE(wo,''), crew=COALESCE(crew,''), jobsite=COALESCE(jobsite,''),
  updated_at=COALESCE(NULLIF(updated_at,''),?)`).run(new Date().toISOString());
db.prepare("UPDATE orders SET shipped_at=COALESCE(NULLIF(updated_at,''),?), qty_done=qty, hold=0 WHERE stage=? AND shipped_at IS NULL")
  .run(new Date().toISOString(), DONE);
db.exec(`CREATE TABLE IF NOT EXISTS materials (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, name TEXT NOT NULL, qty TEXT NOT NULL DEFAULT '',
  received INTEGER NOT NULL DEFAULT 0, received_at TEXT);
  CREATE INDEX IF NOT EXISTS materials_order ON materials(order_id);
  CREATE TABLE IF NOT EXISTS files (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, stored TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS files_order ON files(order_id);`);
db.prepare('UPDATE orders SET neta=COALESCE(neta,0), neta_done=COALESCE(neta_done,0), pm=COALESCE(pm,\'\')').run();
for (const [from, to] of Object.entries(LEGACY_STAGE)) {
  if (STAGES.includes(to) && !STAGES.includes(from)) {
    const n = db.prepare('UPDATE orders SET stage=? WHERE stage=?').run(to, from).changes;
    if (n) log('info', `migrated ${n} order(s) from stage "${from}" to "${to}"`);
  }
}
db.prepare("UPDATE orders SET shipped_at=COALESCE(NULLIF(updated_at,''),?), qty_done=qty, hold=0 WHERE stage=? AND shipped_at IS NULL").run(new Date().toISOString(), DONE);
{
  const odd = db.prepare(`SELECT COUNT(*) n FROM orders WHERE stage NOT IN (${STAGES.map(() => '?').join(',')})`).get(...STAGES).n;
  if (odd) log('warn', `${odd} order(s) have a stage that is not in STAGES; they will show in an "Unknown stage" column on the TV.`);
}

// ---- Validation -----------------------------------------------------------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = msg => new HttpError(400, msg);

const TEXT = { job: 40, wo: 40, pm: 60, crew: 60, item: 120, jobsite: 120, next_step: 160, notes: 1000 };
const LABEL = { pm: 'Project manager', job: 'Job number', wo: 'Work order', crew: 'Crew', item: 'Assembly', jobsite: 'Jobsite', next_step: 'Next step', notes: 'Notes',
  qty: 'Quantity', qty_done: 'Quantity complete', budget_hours: 'Budget hours', actual_hours: 'Actual hours', due: 'Delivery date', stage: 'Stage' };

function validDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}

function clean(body, partial) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Request body must be a JSON object');
  const o = {};
  for (const [f, max] of Object.entries(TEXT)) {
    if (body[f] === undefined || body[f] === null) continue;
    if (typeof body[f] !== 'string' && typeof body[f] !== 'number') throw bad(`${LABEL[f]} must be text`);
    const v = String(body[f]).trim();
    if (v.length > max) throw bad(`${LABEL[f]} is too long (max ${max} characters)`);
    o[f] = v;
  }
  for (const [f, lo, hi, int] of [['qty', 1, 1e6, true], ['qty_done', 0, 1e6, true], ['budget_hours', 0, 1e5, false], ['actual_hours', 0, 1e5, false]]) {
    if (body[f] === undefined || body[f] === null || body[f] === '') continue;
    const raw = typeof body[f] === 'string' ? body[f].trim() : body[f];
    if (typeof raw !== 'number' && !(typeof raw === 'string' && /^\d+(\.\d+)?$/.test(raw))) throw bad(`${LABEL[f]} must be a number from ${lo} to ${hi}`);
    const n = Number(raw);
    if (!Number.isFinite(n) || n < lo || n > hi) throw bad(`${LABEL[f]} must be a number from ${lo} to ${hi}`);
    if (int && !Number.isInteger(n)) throw bad(`${LABEL[f]} must be a whole number`);
    o[f] = n;
  }
  for (const f of ['priority', 'hold', 'neta', 'neta_done']) {
    if (body[f] === undefined || body[f] === null || body[f] === '') continue;
    const v = body[f];
    if (![0, 1, '0', '1', true, false, 'true', 'false'].includes(v)) throw bad(`${f === 'hold' ? 'On hold' : f === 'neta' ? 'NETA testing' : f === 'neta_done' ? 'NETA complete' : 'Priority'} must be yes or no`);
    o[f] = (v === 1 || v === '1' || v === true || v === 'true') ? 1 : 0;
  }
  if (body.due !== undefined && body.due !== null) {
    const due = String(body.due).trim();
    if (due && !validDate(due)) throw bad('Delivery date must look like YYYY-MM-DD');
    o.due = due;
  }
  if (body.stage !== undefined && body.stage !== null && body.stage !== '') {
    if (!STAGES.includes(body.stage)) throw bad('Unknown stage');
    o.stage = body.stage;
  }
  for (const f of ['job', 'item']) if (f in o && !o[f]) throw bad(`${LABEL[f]} is required`);
  if (!partial) {
    if (!o.job || !o.item) throw bad('Job number and assembly are required');
    o.stage ??= STAGES[0];
    o.qty ??= 1;
  } else if (!Object.keys(o).length) throw bad('Nothing to update');
  return o;
}

function checkWo(wo, exceptId) {
  if (wo && db.prepare('SELECT 1 FROM orders WHERE wo=? COLLATE NOCASE AND id<>?').get(wo, exceptId || 0))
    throw bad(`Work order number ${wo} is already used by another order`);
}

// ---- Data access ----------------------------------------------------------
const now = () => new Date().toISOString();
const BOARD_COLS = 'id,job,wo,crew,item,qty,qty_done,stage,due,priority,hold,next_step,budget_hours,actual_hours,neta,neta_done'; // never notes/jobsite/pm/files
const MAT_COLS = `(SELECT COUNT(*) FROM materials m WHERE m.order_id=orders.id) AS mat_total, (SELECT COUNT(*) FROM materials m WHERE m.order_id=orders.id AND m.received=1) AS mat_got`;
const q = {
  active: () => db.prepare(`SELECT orders.*, ${MAT_COLS}, (SELECT COUNT(*) FROM files f WHERE f.order_id=orders.id) AS file_count FROM orders WHERE shipped_at IS NULL ORDER BY id DESC`).all(),
  all: () => db.prepare('SELECT * FROM orders ORDER BY id DESC').all(),
  get: id => db.prepare('SELECT * FROM orders WHERE id=?').get(id),
  board: () => db.prepare(`SELECT ${BOARD_COLS}, ${MAT_COLS} FROM orders WHERE shipped_at IS NULL
      ORDER BY priority DESC, CASE WHEN due='' THEN 1 ELSE 0 END, due, id`).all(),
  shippedRecent: () => db.prepare('SELECT COUNT(*) n FROM orders WHERE shipped_at > ?').get(new Date(Date.now() - 7 * 864e5).toISOString()).n,
  catalog: (term, limit, jobTerm) => {
    const like = '%' + String(term || '').replace(/[\\%_]/g, c => '\\' + c) + '%';
    const jlike = '%' + String(jobTerm || '').replace(/[\\%_]/g, c => '\\' + c) + '%';
    return db.prepare(`SELECT orders.*, ${MAT_COLS}, (SELECT COUNT(*) FROM files f WHERE f.order_id=orders.id) AS file_count FROM orders WHERE shipped_at IS NOT NULL
      AND job LIKE ?3 ESCAPE '\\' AND (job LIKE ?1 ESCAPE '\\' OR wo LIKE ?1 ESCAPE '\\' OR item LIKE ?1 ESCAPE '\\' OR jobsite LIKE ?1 ESCAPE '\\' OR pm LIKE ?1 ESCAPE '\\' OR crew LIKE ?1 ESCAPE '\\')
      ORDER BY shipped_at DESC LIMIT ?2`).all(like, limit, jlike);
  },
};

// Shipping rules in one place: shipped orders are complete, not held, and carry a shipped_at stamp.
// Business rules that depend on the whole job (not just the fields sent): a delivery date is needed once a job leaves Request,
// and a job that requires NETA testing cannot be moved to Ready to Ship (or shipped) until NETA testing is marked complete.
function applyRules(o, cur) {
  const neta = o.neta ?? cur?.neta ?? 0, due = o.due ?? cur?.due ?? '', stage = o.stage ?? cur?.stage ?? STAGES[0];
  if (!neta) o.neta_done = 0;                              // "complete" only means something while NETA is required
  if (NETA_IDX >= 0 && stage === STAGES[NETA_IDX] && !neta) {
    if (o.stage === stage) throw bad(`This job is marked as not needing NETA testing, so it can't be put in ${stage}. Tick "Requires NETA testing" first.`);
    o.stage = STAGES[NETA_IDX + 1];                       // NETA switched off while the job sits in NETA: it moves on
  }
  const idx = STAGES.indexOf(o.stage ?? stage), was = cur ? STAGES.indexOf(cur.stage) : -1;
  if (idx > 0 && !due && ((o.stage !== undefined && was <= 0) || o.due !== undefined)) throw bad('Set a delivery date first (a job needs one once it leaves Request)');
  // NETA gate: a job that requires NETA cannot get past the NETA Testing step until it is marked complete
  const done = o.neta_done ?? cur?.neta_done ?? 0, past = NETA_IDX >= 0 && idx > NETA_IDX, moved = o.stage !== undefined && idx > was;
  const netaEdit = (o.neta !== undefined && o.neta !== (cur?.neta ?? 0)) || (o.neta_done !== undefined && o.neta_done !== (cur?.neta_done ?? 0));
  if (past && neta && !done && (moved || netaEdit))
    throw bad(`This job requires NETA testing. Tick "NETA testing complete" before it moves past ${STAGES[NETA_IDX]}; to change NETA on a job already past it, move it back first.`);
  return o;
}
function finalize(o, cur) {
  const r = { ...(cur || {}), ...o };
  r.qty = r.qty ?? 1; r.qty_done = r.qty_done ?? 0;
  if (r.stage === DONE) {
    r.shipped_at = (cur && cur.shipped_at) || now();
    r.qty_done = r.qty;
    r.hold = 0;
  } else {
    r.shipped_at = null;
    if (r.qty_done > r.qty) r.qty_done = r.qty;
  }
  r.updated_at = now();
  return r;
}

const clients = new Map(); // res -> ip
const broadcast = () => { for (const r of clients.keys()) { try { r.write('data: changed\n\n'); } catch { /* reaped on close */ } } };

function save(row, id) {
  const cols = COLUMNS.map(c => c[0]);
  const NUMERIC = new Set(['budget_hours', 'actual_hours', 'hold', 'qty', 'qty_done', 'priority', 'neta', 'neta_done']);
  const vals = cols.map(c => row[c] ?? (c === 'shipped_at' ? null : NUMERIC.has(c) ? 0 : ''));
  if (id) {
    db.prepare(`UPDATE orders SET ${cols.map(c => c + '=?')} WHERE id=?`).run(...vals, id);
    // shipped_at must stay NULL (not '') when not shipped
    if (!row.shipped_at) db.prepare('UPDATE orders SET shipped_at=NULL WHERE id=?').run(id);
    return q.get(id);
  }
  const r = db.prepare(`INSERT INTO orders (${cols}) VALUES (${cols.map(() => '?')})`).run(...vals);
  const nid = Number(r.lastInsertRowid);
  if (!row.shipped_at) db.prepare('UPDATE orders SET shipped_at=NULL WHERE id=?').run(nid);
  return q.get(nid);
}
function insert(o) {
  checkWo(o.wo, 0);
  applyRules(o, null);
  const base = { job: '', wo: '', crew: '', budget_hours: 0, actual_hours: 0, hold: 0, jobsite: '', item: '', qty: 1, qty_done: 0, stage: STAGES[0], due: '', priority: 0, next_step: '', notes: '', neta: 0, neta_done: 0, pm: '' };
  const row = save(finalize({ ...base, ...o }, null));
  broadcast();
  return row;
}
function update(id, o) {
  const cur = q.get(id);
  if (!cur) return null;
  checkWo(o.wo, id);
  applyRules(o, cur);
  const row = save(finalize(o, cur), id);
  broadcast();
  return row;
}
function remove(id) {
  const stored = db.prepare('SELECT stored FROM files WHERE order_id=?').all(id).map(f => f.stored);
  db.exec('BEGIN IMMEDIATE');
  let n;
  try {
    db.prepare('DELETE FROM materials WHERE order_id=?').run(id); db.prepare('DELETE FROM files WHERE order_id=?').run(id);
    n = db.prepare('DELETE FROM orders WHERE id=?').run(id).changes;
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; }
  stored.forEach(f => fs.rmSync(path.join(FILES_DIR, f), { force: true }));
  if (n) broadcast();
  return n > 0;
}

// ---- Backups: hourly refresh of today's copy; newest 14 days kept ----------
function localDate() { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; }
// Empties the shop: every job, its materials and its uploaded files. Settings (name, stages, PIN) stay; the employee list stays unless asked.
// A copy of the database is saved first (backups/before-clear-*.db), but uploaded files are deleted from the disk for good.
function clearAll(withEmployees) {
  const dir = path.join(DATA_DIR, 'backups'); fs.mkdirSync(dir, { recursive: true });
  const snap = path.join(dir, `before-clear-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  db.exec(`VACUUM INTO '${snap.replace(/'/g, "''")}'`);
  const stored = db.prepare('SELECT stored FROM files').all().map(f => f.stored);
  db.exec('BEGIN IMMEDIATE');
  let n;
  try {
    db.prepare('DELETE FROM materials').run(); db.prepare('DELETE FROM files').run();
    n = db.prepare('DELETE FROM orders').run().changes;
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; }
  let left = 0;   // wipe the whole folder, including files no job pointed at any more
  for (const n of fs.existsSync(FILES_DIR) ? fs.readdirSync(FILES_DIR) : []) { try { fs.rmSync(path.join(FILES_DIR, n), { recursive: true, force: true }); } catch (e) { left++; log('warn', `clear: could not remove ${n}: ${e.message}`); } }
  if (withEmployees) { SET.employees = []; putSet('employees', []); }
  log('warn', `ALL DATA CLEARED from the Settings screen: ${n} jobs, ${stored.length} files${withEmployees ? ', employee list' : ''}; database copy saved as ${path.basename(snap)}`);
  broadcast();
  return { jobs: n, files: stored.length, copy: path.basename(snap), filesLeft: left };
}
function backup(startup) {
  try {
    const dir = path.join(DATA_DIR, 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const final = path.join(dir, `shop-${localDate()}.db`), tmp = final + '.tmp';
    if (startup && fs.existsSync(final)) return; // after a restore, keep today's earlier copy until the first hourly refresh
    fs.rmSync(tmp, { force: true });
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    fs.renameSync(tmp, final); // atomic replace: a half-written backup never becomes "the backup"
    fs.readdirSync(dir).filter(n => /^shop-\d{4}-\d{2}-\d{2}\.db$/.test(n)).sort().slice(0, -14)
      .forEach(n => fs.unlinkSync(path.join(dir, n)));
  } catch (e) { log('error', `backup failed: ${e.message}`); }
}
backup(true);
setInterval(() => backup(false), 3600e3).unref();

// ---- HTTP helpers ---------------------------------------------------------
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const eq = (a, b) => crypto.timingSafeEqual(sha(a), sha(b)); // hashing first hides the secret's length
const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
function send(res, code, body, type = 'application/json', extra = {}) {
  const buf = Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(code, { ...SEC_HEADERS, 'Content-Type': type, ...(type.startsWith('text/html') ? { 'Content-Security-Policy': CSP } : {}), ...extra });
  res.end(buf);
}
// Behind a trusted proxy that APPENDS to X-Forwarded-For (nginx $proxy_add_x_forwarded_for, most load balancers),
// the last entry is the address the proxy itself saw; earlier entries are client-supplied and can be forged.
const clientIp = req => {
  if (TRUST_PROXY) { const p = String(req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(Boolean); if (p.length) return p[p.length - 1]; }
  return req.socket.remoteAddress || '?';
};

function readBody(req) {
  return new Promise((ok, fail) => {
    const chunks = []; let n = 0, dead = false;
    req.on('data', c => {
      if (dead) return;
      n += c.length;
      if (n > 65536) { dead = true; req.resume(); fail(new HttpError(413, 'Request too large')); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (dead) return;
      try { const s = Buffer.concat(chunks).toString('utf8'); ok(s ? JSON.parse(s) : {}); } catch { fail(bad('Invalid JSON')); }
    });
    req.on('error', () => fail(bad('Request interrupted')));
  });
}

function readRaw(req, max) {
  return new Promise((ok, fail) => {
    const chunks = []; let n = 0, dead = false;
    req.on('data', c => { if (dead) return; n += c.length; if (n > max) { dead = true; req.resume(); fail(new HttpError(413, `File too large (max ${Math.round(max / 1048576)} MB)`)); return; } chunks.push(c); });
    req.on('end', () => { if (!dead) ok(Buffer.concat(chunks)); });
    req.on('error', () => fail(bad('Upload interrupted')));
  });
}

// Failed-PIN throttle: 5 misses per client IP, then locked for a minute.
const fails = new Map();
function pinGate(req) {
  const ip = clientIp(req);
  let f = fails.get(ip);
  if (f && f.until && f.until <= Date.now()) { fails.delete(ip); f = undefined; } // lockout served: start counting afresh
  if (f && f.until > Date.now()) throw new HttpError(429, 'Too many wrong PINs. Wait a minute and try again.');
  if (pinOk(String(req.headers['x-admin-pin'] || ''))) { fails.delete(ip); return; }
  const n = (f && Date.now() - f.last < 600e3 ? f.n : 0) + 1;
  if (!fails.has(ip) && fails.size >= 10000) fails.delete(fails.keys().next().value);
  fails.set(ip, { n, until: n >= 5 ? Date.now() + 60e3 : 0, last: Date.now() });
  log('warn', `wrong PIN from ${ip} (attempt ${n})`);
  throw new HttpError(401, 'Wrong PIN');
}
setInterval(() => { for (const [ip, f] of fails) if (Date.now() - f.last > 600e3) fails.delete(ip); }, 60e3).unref();

const csvCell = v => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
  return `"${s.replace(/"/g, '""')}"`;
};
const STATIC = { '/': 'board.html', '/admin': 'admin.html', '/qr.js': 'qr.js', '/i18n.js': 'i18n.js', '/logo-mark.png': 'logo-mark.png', '/logo.png': 'logo.png' };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png' };
const MAX_SSE = 200, MAX_SSE_IP = 40;


// ---- Materials, files, build-sheet reading ------------------------------------
const FILE_TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', csv: 'text/csv', txt: 'text/plain',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword', dwg: 'application/octet-stream', dxf: 'application/octet-stream' };
const needOrder = id => { const o = db.prepare('SELECT id FROM orders WHERE id=?').get(id); if (!o) throw new HttpError(404, 'Order not found'); return o; };
const materialsOf = id => db.prepare('SELECT id,name,qty,received,received_at FROM materials WHERE order_id=? ORDER BY id').all(id);
const filesOf = id => db.prepare('SELECT id,name,size,created_at FROM files WHERE order_id=? ORDER BY id').all(id);
function cleanMaterial(m) {
  if (!m || typeof m !== 'object') throw bad('Each material needs a name');
  const name = typeof m.name === 'string' ? m.name.trim() : '', qty = typeof m.qty === 'string' || typeof m.qty === 'number' ? String(m.qty).trim() : '';
  if (!name || name.length > 160) throw bad('A material name must be 1 to 160 characters');
  if (qty.length > 40) throw bad('A material quantity is too long (max 40 characters)');
  return { name, qty };
}
function addMaterials(orderId, items) {
  needOrder(orderId);   // the request body is read first, so check again that the job still exists
  if (!Array.isArray(items) || !items.length || items.length > 300) throw bad('Send 1 to 300 materials at a time');
  const have = db.prepare('SELECT COUNT(*) n FROM materials WHERE order_id=?').get(orderId).n;
  if (have + items.length > 1000) throw bad('A job can have at most 1000 materials');
  const rows = items.map(cleanMaterial);
  db.exec('BEGIN IMMEDIATE');
  try { const st = db.prepare('INSERT INTO materials (order_id,name,qty) VALUES (?,?,?)'); rows.forEach(m => st.run(orderId, m.name, m.qty)); db.exec('COMMIT'); }
  catch (e) { try { db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; }
  db.prepare('UPDATE orders SET updated_at=? WHERE id=?').run(now(), orderId);
  broadcast();
}
const safeName = n => String(n || 'file').replace(/[\\/\u0000-\u001f\u007f"]/g, '_').replace(/^\.+/, '').trim().slice(0, 120) || 'file';
async function saveFile(orderId, rawName, buf) {
  needOrder(orderId);
  const name = safeName(rawName), ext = (name.split('.').pop() || '').toLowerCase();
  if (!FILE_TYPES[ext] || !name.includes('.')) throw bad('That file type is not allowed. Use PDF, image, Excel, Word, CSV or text files.');
  if (!buf.length) throw bad('The file is empty');
  if (ext === 'pdf' && buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw bad('That file is not a valid PDF');
  if (db.prepare('SELECT COUNT(*) n FROM files WHERE order_id=?').get(orderId).n >= 25) throw bad('A job can have at most 25 files');
  fs.mkdirSync(FILES_DIR, { recursive: true });
  const stored = `${orderId}-${crypto.randomUUID()}`;
  fs.writeFileSync(path.join(FILES_DIR, stored), buf, { mode: 0o640 });
  const id = Number(db.prepare('INSERT INTO files (order_id,name,size,stored,created_at) VALUES (?,?,?,?,?)').run(orderId, name, buf.length, stored, now()).lastInsertRowid);
  db.prepare('UPDATE orders SET updated_at=? WHERE id=?').run(now(), orderId);
  broadcast();
  return { id, name, size: buf.length };
}
let extracting = 0;
async function extractMaterials(orderId, fileId) {
  if (!ANTHROPIC_KEY) throw new HttpError(501, 'Automatic material lists are not set up on this server. Ask IT to set ANTHROPIC_API_KEY, or type the list in.');
  const f = db.prepare('SELECT * FROM files WHERE id=? AND order_id=?').get(fileId, orderId);
  if (!f) throw new HttpError(404, 'File not found');
  if (!/\.pdf$/i.test(f.name)) throw bad('Only PDF build sheets can be read automatically');
  if (f.size > 20 * 1024 * 1024) throw bad('That PDF is too large to read automatically (max 20 MB)');
  if (extracting >= 2) throw new HttpError(503, 'Another build sheet is being read. Try again in a minute.');
  extracting++;
  try {
    let data; try { data = fs.readFileSync(path.join(FILES_DIR, f.stored)).toString('base64'); } catch { throw new HttpError(404, 'The file is missing from the server disk'); }
    let resp;
    try {
      resp = await fetch(`${ANTHROPIC_URL}/v1/messages`, {
        method: 'POST', signal: AbortSignal.timeout(150e3),
        headers: { 'content-type': 'application/json', 'x-api-key': ANTHROPIC_KEY, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: EXTRACT_MODEL, max_tokens: 8000,
          tools: [{ name: 'record_materials', description: 'Record the bill of materials found in the build sheet.',
            input_schema: { type: 'object', required: ['items'], properties: { items: { type: 'array', items: { type: 'object', required: ['name', 'qty'],
              properties: { name: { type: 'string', description: 'Material description including size/spec/part number' }, qty: { type: 'string', description: 'Quantity with unit, e.g. "40 ft" or "12"' } } } } } } }],
          tool_choice: { type: 'tool', name: 'record_materials' },
          messages: [{ role: 'user', content: [
            { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } },
            { type: 'text', text: 'This is a prefabrication build sheet for an electrical contractor. List every material, part and component that has to be ordered or pulled to build the assembly (a bill of materials). One entry per distinct item. Copy descriptions, sizes and part numbers exactly as written; do not invent items or quantities. If a quantity is not stated, use an empty string.' }] }],
        }),
      });
    } catch (e) { throw new HttpError(502, `Could not reach the reading service (${e.name === 'TimeoutError' ? 'timed out' : 'network error'}). Type the list in, or try again.`); }
    if (!resp.ok) { log('error', `material extraction failed: HTTP ${resp.status}`); throw new HttpError(502, `The reading service refused the request (HTTP ${resp.status}). Ask IT to check the API key and network access.`); }
    const j = await resp.json().catch(() => null);
    const block = j && Array.isArray(j.content) ? j.content.find(b => b.type === 'tool_use') : null;
    const raw = block && block.input && Array.isArray(block.input.items) ? block.input.items : null;
    if (!raw) throw new HttpError(502, 'The build sheet could not be read. Type the list in instead.');
    const items = [];
    for (const m of raw.slice(0, 300)) {
      if (!m || typeof m.name !== 'string' || !m.name.trim()) continue;
      items.push({ name: m.name.trim().slice(0, 160), qty: String(m.qty ?? '').trim().slice(0, 40) });
    }
    return { items };
  } finally { extracting--; }
}

// ---- Settings API -----------------------------------------------------------
function lastBackup() {
  try { const d = path.join(DATA_DIR, 'backups'); const t = fs.readdirSync(d).filter(n => n.endsWith('.db')).map(n => fs.statSync(path.join(d, n)).mtimeMs); return t.length ? new Date(Math.max(...t)).toISOString() : null; }
  catch { return null; }
}
function settingsView() {
  return { name: SET.name, stages: STAGES.slice(), production: SET.production.slice(), dueSoonDays: SET.dueSoonDays, pageSeconds: SET.pageSeconds, employees: SET.employees.slice(), jobsPerDayLimit: SET.jobsPerDayLimit, allowClear: ALLOW_CLEAR,
    info: { orders: db.prepare('SELECT COUNT(*) n FROM orders').get().n, lastBackup: lastBackup(), screens: clients.size, boardKeySet: !!BOARD_KEY, pinChangedHere: !!PIN_HASH, production: PROD, now: now(), extract: !!ANTHROPIC_KEY, files: db.prepare('SELECT COUNT(*) n FROM files').get().n, netaStage: NETA_IDX >= 0 ? STAGES[NETA_IDX] : null } };
}
function intIn(v, lo, hi, label) {
  const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v;
  if (!Number.isInteger(n) || n < lo || n > hi) throw bad(`${label} must be a whole number from ${lo} to ${hi}`);
  return n;
}
function applySettings(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Request body must be a JSON object');
  const next = {};
  if (body.name !== undefined) { const v = typeof body.name === 'string' ? body.name.trim() : ''; if (!v || v.length > 60) throw bad('Board name must be 1 to 60 characters'); next.name = v; }
  if (body.dueSoonDays !== undefined) next.dueSoonDays = intIn(body.dueSoonDays, 0, 14, '"Due soon" days');
  if (body.pageSeconds !== undefined) next.pageSeconds = intIn(body.pageSeconds, 3, 120, 'Seconds per page');
  if (body.jobsPerDayLimit !== undefined) next.jobsPerDayLimit = intIn(body.jobsPerDayLimit, 1, 20, 'Jobs per person per day');
  if (body.employees !== undefined) {
    if (!Array.isArray(body.employees)) throw bad('Employees must be a list of names');
    const names = body.employees.map(x => (typeof x === 'string' ? x.trim().replace(/\s+/g, ' ') : '')).filter(Boolean);
    if (names.length > 200) throw bad('There can be at most 200 employees');
    if (names.some(x => x.length > 60)) throw bad('An employee name must be 60 characters or fewer');
    const seen = new Set(); for (const x of names) { const k = x.toLowerCase(); if (seen.has(k)) throw bad(`Employee name listed twice: ${x}`); seen.add(k); }
    next.employees = names;
  }
  if (body.stages !== undefined) {
    if (!Array.isArray(body.stages) || body.stages.length !== STAGES.length) throw bad(`There must be exactly ${STAGES.length} stages (adding or removing stages is done by IT)`);
    const names = body.stages.map(x => (typeof x === 'string' ? x.trim() : ''));
    if (names.some(x => !x || x.length > 30)) throw bad('Each stage name must be 1 to 30 characters');
    if (names.some(x => x.startsWith('__renaming_'))) throw bad('Stage names cannot start with "__renaming_"');
    if (new Set(names.map(x => x.toLowerCase())).size !== names.length) throw bad('Stage names must be different from each other');
    next.stages = names;
  }
  if (body.production !== undefined) {
    const p = body.production;
    if (!Array.isArray(p) || p.some(i => !Number.isInteger(i) || i < 0 || i > STAGES.length - 2) || new Set(p).size !== p.length) throw bad('Invalid "in production" stages');
    next.production = p.slice().sort((a, b) => a - b);
  }
  if (!Object.keys(next).length) throw bad('Nothing to update');
  if (next.stages) {
    const old = STAGES, changed = next.stages.map((n, i) => [old[i], n, i]).filter(([a, b]) => a !== b);
    if (changed.length) {
      db.exec('BEGIN IMMEDIATE');
      try {
        changed.forEach(([a, , i]) => db.prepare('UPDATE orders SET stage=? WHERE stage=?').run(`__renaming_${i}__`, a));   // two steps, so swapping two names works
        changed.forEach(([, b, i]) => db.prepare('UPDATE orders SET stage=? WHERE stage=?').run(b, `__renaming_${i}__`));
        putSet('stages', next.stages);
        const newDone = next.stages[next.stages.length - 1];   // re-apply the shipping rules for the new last stage
        db.prepare('UPDATE orders SET shipped_at=NULL WHERE stage<>? AND shipped_at IS NOT NULL').run(newDone);
        db.prepare("UPDATE orders SET shipped_at=?, qty_done=qty, hold=0 WHERE stage=? AND shipped_at IS NULL").run(now(), newDone);
        if (!next.production && !getSet('production')) putSet('production', SET.production);
        db.exec('COMMIT');
      } catch (e) { try { db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; }
      STAGES = next.stages; DONE = STAGES[STAGES.length - 1];
      log('info', `stages renamed: ${changed.map(([a, b]) => `"${a}" -> "${b}"`).join(', ')}`);
    }
  }
  if (next.stages && !next.production) putSet('production', SET.production);
  for (const k of ['name', 'dueSoonDays', 'pageSeconds', 'production', 'employees', 'jobsPerDayLimit']) if (next[k] !== undefined) { SET[k] = next[k]; putSet(k, next[k]); }
  broadcast();
}

// ---- Demo data (only with SEED=1 on an empty database) --------------------
if ((process.env.SEED === '1' || process.argv.includes('--seed')) && !db.prepare('SELECT 1 FROM orders').get()) {
  if (!SET.employees.length) { SET.employees = ['Carlos Mendez', 'Dana Wright', 'Jake Thompson', 'Luis Ortega', 'Maria Lopez', 'Sam Patel']; putSet('employees', SET.employees); }
  const d = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  [
    ['ATL16', 'FAB-0024', 'Ductbank frames', 30, 18, 'Assembly', d(3), 1, 'Carlos Mendez', 80, 56, 0, 'Finish welds, then labeling', 1, 'M. Rivera'],
    ['ATL18', 'FAB-0025', 'Conduit racks', 12, 0, 'Kitting Storage', d(6), 0, 'Jake Thompson', 40, 0, 0, 'Stage miscellaneous material', 0, 'T. Nguyen'],
    ['ATL16', 'FAB-0026', 'Strut assemblies', 48, 10, 'Kitting', d(2), 0, 'Maria Lopez', 60, 20, 0, 'Finish kits for build sheet', 0, 'M. Rivera'],
    ['ATL20', 'FAB-0027', 'Equipment racks', 10, 6, 'Assembly', d(-1), 0, 'Carlos Mendez', 50, 55, 0, 'Add crew, finish today', 1, 'D. Patel'],
    ['ATL18', 'FAB-0028', 'Panel assemblies', 8, 8, 'QA/QC', d(1), 0, 'Dana Wright', 10, 6, 0, 'Inspect and sign off', 1, 'T. Nguyen'],
    ['ATL22', 'FAB-0029', 'Hanger assemblies', 40, 40, 'Ready to Ship', d(0), 1, 'Luis Ortega', 16, 12, 0, 'Load truck by 2pm', 0, 'D. Patel'],
    ['ATL22', 'FAB-0030', 'Conduit bends', 36, 0, 'Material Procurement', d(8), 0, '', 30, 0, 1, 'Awaiting conduit delivery', 0, 'M. Rivera'],
    ['ATL24', 'FAB-0031', 'Switchgear skids', 4, 0, 'Request', '', 0, '', 0, 0, 0, 'PM to set due date', 1, 'D. Patel'],
  ].forEach(([job, wo, item, qty, qty_done, stage, due, priority, crew, budget_hours, actual_hours, hold, next_step, neta, pm]) => {
    const o = insert({ job, wo, item, qty, qty_done, stage, due, priority, crew, budget_hours, actual_hours, hold, next_step, neta, pm });
    if (wo === 'FAB-0030') addMaterials(o.id, [{ name: '3/4" EMT conduit, 10 ft', qty: '40' }, { name: '3/4" EMT couplings', qty: '60' }, { name: 'Strut straps', qty: '80' }]);
    if (wo === 'FAB-0030') { const m = materialsOf(o.id)[0]; db.prepare('UPDATE materials SET received=1, received_at=? WHERE id=?').run(now(), m.id); }
  });
}

// ---- Server ---------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  try {
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, { error: 'Bad request' }); }
    let p = url.pathname;
    if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
    const keyOk = () => !BOARD_KEY || eq(url.searchParams.get('key') || '', BOARD_KEY);

    if (p === '/healthz') {
      try { db.prepare('SELECT 1').get(); return send(res, 200, 'ok', 'text/plain'); }
      catch { return send(res, 503, 'database error', 'text/plain'); }
    }

    if (p === '/api/stream' && req.method === 'GET') {
      if (!keyOk()) return send(res, 401, { error: 'Board key required' });
      const ip = clientIp(req);
      const mine = [...clients.values()].filter(x => x === ip).length;
      if (clients.size >= MAX_SSE || mine >= MAX_SSE_IP) return send(res, 503, { error: 'Too many live connections' });
      res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': 'text/event-stream', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write('retry: 3000\n\n');
      clients.set(res, ip);
      const drop = () => clients.delete(res);
      res.on('close', drop); res.on('error', drop); req.on('close', drop);
      return;
    }

    if (p === '/api/board' && req.method === 'GET') {
      if (!keyOk()) return send(res, 401, { error: 'Board key required' });
      return send(res, 200, { name: SET.name, stages: STAGES, orders: q.board(), shipped7d: q.shippedRecent(), netaStage: NETA_IDX >= 0 ? STAGES[NETA_IDX] : null, now: now(), dueSoonDays: SET.dueSoonDays, pageSeconds: SET.pageSeconds, production: SET.production.map(i => STAGES[i]).filter(Boolean) });
    }

    if (p.startsWith('/api/')) {
      pinGate(req);
      if (p === '/api/settings' && req.method === 'GET') return send(res, 200, settingsView());
      if (p === '/api/settings' && req.method === 'PUT') { applySettings(await readBody(req)); return send(res, 200, settingsView()); }
      if (p === '/api/clear' && req.method === 'POST') {
        const b = await readBody(req);
        if (!ALLOW_CLEAR) throw new HttpError(403, 'Clearing all data is switched off on this server (ALLOW_CLEAR=0)');
        if (!b || b.confirm !== 'CLEAR ALL') throw bad('Type CLEAR ALL to confirm');
        return send(res, 200, clearAll(b.employees === true));
      }
      if (p === '/api/settings/pin' && req.method === 'POST') {
        const b = await readBody(req), np = b && typeof b.pin === 'string' ? b.pin : '';
        if (!/^[\x21-\x7E]{6,64}$/.test(np)) throw bad('The new PIN must be 6 to 64 letters, numbers or symbols, with no spaces');
        if (np === '1234') throw bad('Choose a PIN other than 1234');
        PIN_HASH = hashPin(np); putSet('pin_hash', PIN_HASH);
        verified.clear(); verified.add(crypto.createHash('sha256').update(np).digest('hex')); fails.clear();
        log('info', `admin PIN changed from ${clientIp(req)}`);
        return send(res, 200, { ok: true });
      }
      if (p === '/api/orders' && req.method === 'GET') return send(res, 200, { stages: STAGES, orders: q.active(), employees: SET.employees, jobsPerDayLimit: SET.jobsPerDayLimit, boardKey: BOARD_KEY, netaStage: NETA_IDX >= 0 ? STAGES[NETA_IDX] : null, extract: !!ANTHROPIC_KEY });
      if (p === '/api/catalog' && req.method === 'GET') {
        const lim = Math.min(Math.max(parseInt(url.searchParams.get('limit'), 10) || 100, 1), 500);
        return send(res, 200, { orders: q.catalog(url.searchParams.get('q') || '', lim, url.searchParams.get('job') || '') });
      }
      let mm;
      if ((mm = p.match(/^\/api\/orders\/(\d+)\/materials$/))) {
        const oid = +mm[1]; needOrder(oid);
        if (req.method === 'GET') return send(res, 200, { materials: materialsOf(oid) });
        if (req.method === 'POST') { const b = await readBody(req); addMaterials(oid, b && b.items); return send(res, 201, { materials: materialsOf(oid) }); }
      }
      if ((mm = p.match(/^\/api\/orders\/(\d+)\/materials\/extract$/)) && req.method === 'POST') {
        const oid = +mm[1]; needOrder(oid); const b = await readBody(req);
        return send(res, 200, await extractMaterials(oid, Number(b && b.file_id)));
      }
      if ((mm = p.match(/^\/api\/materials\/(\d+)$/))) {
        const mid = +mm[1], cur = db.prepare('SELECT * FROM materials WHERE id=?').get(mid);
        if (!cur) return send(res, 404, { error: 'Material not found' });
        if (req.method === 'PATCH') {
          const b = await readBody(req); if (!b || typeof b !== 'object') throw bad('Request body must be a JSON object');
          let { name, qty } = cur, rec = cur.received, at = cur.received_at;
          if (b.name !== undefined || b.qty !== undefined) ({ name, qty } = cleanMaterial({ name: b.name ?? cur.name, qty: b.qty ?? cur.qty }));
          if (b.received !== undefined) { if (![true, false, 0, 1].includes(b.received)) throw bad('"received" must be true or false'); rec = b.received ? 1 : 0; at = rec ? (cur.received ? cur.received_at : now()) : null; }
          db.prepare('UPDATE materials SET name=?,qty=?,received=?,received_at=? WHERE id=?').run(name, qty, rec, at, mid);
          db.prepare('UPDATE orders SET updated_at=? WHERE id=?').run(now(), cur.order_id); broadcast();
          return send(res, 200, db.prepare('SELECT id,name,qty,received,received_at FROM materials WHERE id=?').get(mid));
        }
        if (req.method === 'DELETE') { db.prepare('DELETE FROM materials WHERE id=?').run(mid); broadcast(); return send(res, 200, { ok: true }); }
      }
      if ((mm = p.match(/^\/api\/orders\/(\d+)\/files$/))) {
        const oid = +mm[1]; needOrder(oid);
        if (req.method === 'GET') return send(res, 200, { files: filesOf(oid) });
        if (req.method === 'POST') return send(res, 201, await saveFile(oid, url.searchParams.get('name'), await readRaw(req, MAX_FILE)));
      }
      if ((mm = p.match(/^\/api\/files\/(\d+)$/))) {
        const f = db.prepare('SELECT * FROM files WHERE id=?').get(+mm[1]);
        if (!f) return send(res, 404, { error: 'File not found' });
        if (req.method === 'GET') {
          let buf; try { buf = fs.readFileSync(path.join(FILES_DIR, f.stored)); } catch { return send(res, 404, { error: 'The file is missing from the server disk' }); }
          const ext = f.name.split('.').pop().toLowerCase();
          return send(res, 200, buf, FILE_TYPES[ext] || 'application/octet-stream', { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'Content-Security-Policy': "default-src 'none'; sandbox" });
        }
        if (req.method === 'DELETE') { db.prepare('DELETE FROM files WHERE id=?').run(f.id); fs.rmSync(path.join(FILES_DIR, f.stored), { force: true }); broadcast(); return send(res, 200, { ok: true }); }
      }
      if (p === '/api/export.csv' && req.method === 'GET') {
        const rows = q.all(), cols = COLUMNS.map(c => c[0]).concat('id');
        const body = [cols.join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))].join('\r\n');
        return send(res, 200, body, 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="shop-orders.csv"' });
      }
      if (p === '/api/orders' && req.method === 'POST') return send(res, 201, insert(clean(await readBody(req), false)));
      const m = p.match(/^\/api\/orders\/(\d+)$/);
      if (m && req.method === 'PATCH') {
        const r = update(+m[1], clean(await readBody(req), true));
        return r ? send(res, 200, r) : send(res, 404, { error: 'Order not found' });
      }
      if (m && req.method === 'DELETE') return remove(+m[1]) ? send(res, 200, { ok: true }) : send(res, 404, { error: 'Order not found' });
      return send(res, 404, { error: 'Not found' });
    }

    if (STATIC[p] && (req.method === 'GET' || req.method === 'HEAD')) {
      const f = STATIC[p];
      return send(res, 200, fs.readFileSync(path.join(__dirname, 'public', f)), MIME[path.extname(f)]);
    }
    return send(res, 404, 'Not found', 'text/plain');
  } catch (e) {
    if (e instanceof HttpError) {
      return send(res, e.status, { error: e.message }, 'application/json', e.status === 429 ? { 'Retry-After': '60' } : {});
    }
    log('error', `${req.method} ${req.url}: ${e.stack || e}`);
    if (!res.headersSent) send(res, 500, { error: 'Server error' });
    else res.end();
  }
});
server.on('clientError', (e, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); });
server.keepAliveTimeout = 65e3;
server.on('error', e => { log('error', `cannot listen on port ${PORT}: ${e.message}`); process.exit(1); });
server.listen(PORT, () => log('info', `Shop board on :${PORT} (TV: /  Update: /admin)${ADMIN_PIN === '1234' ? '  WARNING: default ADMIN_PIN' : ''}`));

setInterval(() => { for (const r of clients.keys()) { try { r.write(': ping\n\n'); } catch { clients.delete(r); } } }, 25e3).unref();

process.on('unhandledRejection', e => log('error', `unhandledRejection: ${e && e.stack || e}`));
process.on('uncaughtException', e => { log('error', `uncaughtException: ${e && e.stack || e}`); process.exit(1); }); // restart policy brings it back clean

// ---- Graceful shutdown (Docker sends SIGTERM) -----------------------------
function shutdown(sig) {
  log('info', `${sig} received, shutting down`);
  const t = setTimeout(() => process.exit(0), 4000); t.unref();
  for (const r of clients.keys()) { try { r.end(); } catch { /* ignore */ } }
  server.close(() => { try { db.close(); } catch { /* ignore */ } process.exit(0); });
  server.closeIdleConnections?.();
  setTimeout(() => server.closeAllConnections?.(), 500).unref(); // anything still open after a short grace period
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
