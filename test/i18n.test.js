'use strict';
// Guards the Spanish translation: every string the pages pass to t() must have a Spanish entry,
// and the stage names and server messages must translate.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dir = path.join(__dirname, '..', 'public');
function load(lang, search = '') {
  const store = { lang };
  const ctx = { window: {}, document: { documentElement: {} }, location: { search, href: 'http://x/' + search, replace() {} }, URL, URLSearchParams,
    localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; } }, addEventListener() {} };
  ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(dir, 'i18n.js'), 'utf8'), ctx);
  return ctx;
}
const src = fs.readFileSync(path.join(dir, 'i18n.js'), 'utf8');
const dictKeys = new Set([...src.matchAll(/'((?:[^'\\]|\\.)*)'\s*:/g)].map(m => JSON.parse('"' + m[1].replace(/\\'/g, "'").replace(/"/g, '\\"') + '"')));

test('every string passed to t() in the pages has a Spanish entry', () => {
  const missing = [];
  for (const f of ['admin.html', 'board.html']) {
    const html = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of html.matchAll(/\bt\(((?:[^()]|\([^()]*\))*)\)/g)) {
      const first = m[1].split(/,\s*\{/)[0];
      for (const q of first.matchAll(/'((?:[^'\\]|\\.)*)'/g)) {
        if (/===?\s*$/.test(first.slice(0, q.index))) continue;   // a value being compared, not text to show
        const k = JSON.parse('"' + q[1].replace(/\\'/g, "'").replace(/"/g, '\\"') + '"');
        if (!dictKeys.has(k)) missing.push(`${f}: ${k}`);
      }
    }
  }
  assert.deepStrictEqual(missing, []);
});

test('Spanish: t() fills slots, stage names translate, renamed stages are left alone', () => {
  const es = load('es');
  assert.strictEqual(es.t('Advance ▶ {s}', { s: 'x' }), 'Avanzar ▶ x');
  assert.strictEqual(es.I.stage('Kitting Storage'), 'Almacén de kits');
  assert.strictEqual(es.I.stage('Welding'), 'Welding');
  assert.strictEqual(es.t('No such text'), 'No such text');
  for (const n of ['Request', 'Material Procurement', 'Kitting Storage', 'Kitting', 'Assembly', 'Labeling', 'QA/QC', 'NETA Testing', 'Ready to Ship', 'Shipped to Site']) assert.notStrictEqual(es.I.stage(n), n);
});

test('English is the default and changes nothing', () => {
  const en = load('');
  assert.strictEqual(en.I.lang, 'en');
  assert.strictEqual(en.t('Advance ▶ {s}', { s: 'x' }), 'Advance ▶ x');
  assert.strictEqual(en.I.stage('Assembly'), 'Assembly');
  assert.strictEqual(en.I.err('Wrong PIN'), 'Wrong PIN');
});

test('?lang= sets the language and is remembered', () => {
  assert.strictEqual(load('', '?lang=es').I.lang, 'es');
  assert.strictEqual(load('es', '?lang=en').I.lang, 'en');
});

test('server messages are translated, including ones with numbers', () => {
  const es = load('es').I;
  assert.strictEqual(es.err('Wrong PIN'), 'PIN incorrecto');
  assert.match(es.err('Quantity must be a whole number'), /entero/);
  assert.match(es.err('Work order number FAB-1 is already used by another order'), /FAB-1/);
  assert.match(es.err('There must be exactly 10 stages (adding or removing stages is done by IT)'), /10 etapas/);
  assert.strictEqual(es.err('Something new'), 'Something new');
});

test('lookups ignore Object prototype names', () => {
  const es = load('es').I;
  assert.strictEqual(es.stage('constructor'), 'constructor');
  assert.strictEqual(es.t('toString'), 'toString');
  assert.strictEqual(es.err('hasOwnProperty'), 'hasOwnProperty');
});

test('server field labels read correctly with no gendered article', () => {
  const es = load('es').I;
  assert.strictEqual(es.err('Crew is required'), 'Cuadrilla: campo obligatorio');
  assert.strictEqual(es.err('Seconds per page must be a whole number from 3 to 120'), 'Segundos por página: debe ser un número entero de 3 a 120');
});
