/* qr.js - tiny dependency-free QR Code generator (byte mode, versions 1-20).
 * Public domain. Usage: QR.svg(text, {size, margin, ecc}), QR.matrix(text, ecc). */
(function (root) {
  'use strict';

  var MAX_VERSION = 20;
  // Per-version tables for versions 1..20, ECC order L, M, Q, H.
  var EC_PER_BLOCK = {
    L: [7,10,15,20,26,18,20,24,30,18,20,24,26,30,22,24,28,30,28,28],
    M: [10,16,26,18,24,16,18,22,22,26,30,22,22,24,24,28,28,26,26,26],
    Q: [13,22,18,26,18,24,18,22,20,24,28,26,24,20,30,24,28,28,26,30],
    H: [17,28,22,16,22,28,26,26,24,28,24,28,22,24,24,30,28,28,26,28]
  };
  var NUM_BLOCKS = {
    L: [1,1,1,1,1,2,2,2,2,4,4,4,4,4,6,6,6,6,7,8],
    M: [1,1,1,2,2,4,4,4,5,5,5,8,9,9,10,10,11,13,14,16],
    Q: [1,1,2,2,4,4,6,6,8,8,8,10,12,16,12,17,16,18,21,20],
    H: [1,1,2,4,4,4,5,6,8,8,11,11,16,16,18,16,19,21,25,25]
  };
  var FORMAT_BITS = { L: 1, M: 0, Q: 3, H: 2 };

  // GF(256), primitive polynomial 0x11D
  var EXP = new Array(512), LOG = new Array(256);
  (function () {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      EXP[i] = x; LOG[x] = i;
      x <<= 1; if (x & 256) x ^= 0x11D;
    }
    for (i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();
  function gmul(a, b) { return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]]; }

  function rsGenerator(deg) {
    var g = [1];
    for (var i = 0; i < deg; i++) {
      var n = new Array(g.length + 1);
      for (var k = 0; k < n.length; k++) n[k] = 0;
      for (var j = 0; j < g.length; j++) {
        n[j] ^= g[j];
        n[j + 1] ^= gmul(g[j], EXP[i]);
      }
      g = n;
    }
    return g; // highest degree first, leading 1
  }
  function rsRemainder(data, gen) {
    var deg = gen.length - 1, res = [], i;
    for (i = 0; i < deg; i++) res.push(0);
    for (i = 0; i < data.length; i++) {
      var f = data[i] ^ res.shift();
      res.push(0);
      if (f) for (var j = 0; j < deg; j++) res[j] ^= gmul(gen[j + 1], f);
    }
    return res;
  }

  function utf8(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c >= 0xD800 && c < 0xDC00 && i + 1 < str.length) {
        var d = str.charCodeAt(i + 1);
        if (d >= 0xDC00 && d < 0xE000) { c = 0x10000 + ((c - 0xD800) << 10) + (d - 0xDC00); i++; }
      }
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | c >> 6, 0x80 | c & 63);
      else if (c < 0x10000) out.push(0xE0 | c >> 12, 0x80 | c >> 6 & 63, 0x80 | c & 63);
      else out.push(0xF0 | c >> 18, 0x80 | c >> 12 & 63, 0x80 | c >> 6 & 63, 0x80 | c & 63);
    }
    return out;
  }

  function rawModules(v) {
    var r = (16 * v + 128) * v + 64;
    if (v >= 2) {
      var n = Math.floor(v / 7) + 2;
      r -= (25 * n - 10) * n - 55;
      if (v >= 7) r -= 36;
    }
    return r;
  }
  function alignPositions(v) {
    if (v === 1) return [];
    var n = Math.floor(v / 7) + 2, size = v * 4 + 17;
    var step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2;
    var p = [6];
    for (var pos = size - 7, tmp = []; tmp.length < n - 1; pos -= step) tmp.unshift(pos);
    return p.concat(tmp);
  }

  function buildCodewords(bytes, v, ecc) {
    var total = Math.floor(rawModules(v) / 8);
    var nb = NUM_BLOCKS[ecc][v - 1], ecLen = EC_PER_BLOCK[ecc][v - 1];
    var dataCap = total - ecLen * nb;
    // bit stream
    var bits = [];
    function put(val, len) { for (var i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
    put(4, 4);
    put(bytes.length, v < 10 ? 8 : 16);
    for (var i = 0; i < bytes.length; i++) put(bytes[i], 8);
    var cap = dataCap * 8;
    for (i = 0; i < 4 && bits.length < cap; i++) bits.push(0);
    while (bits.length % 8) bits.push(0);
    var data = [];
    for (i = 0; i < bits.length; i += 8) {
      var b = 0; for (var k = 0; k < 8; k++) b = b << 1 | bits[i + k];
      data.push(b);
    }
    for (var pad = 0xEC; data.length < dataCap; pad ^= 0xEC ^ 0x11) data.push(pad);
    // split into blocks
    var numShort = nb - total % nb, shortLen = Math.floor(total / nb);
    var gen = rsGenerator(ecLen), blocks = [], pos = 0;
    for (i = 0; i < nb; i++) {
      var dl = shortLen - ecLen + (i < numShort ? 0 : 1);
      var d = data.slice(pos, pos + dl); pos += dl;
      blocks.push({ d: d, e: rsRemainder(d, gen) });
    }
    var out = [], maxD = shortLen - ecLen + 1;
    for (i = 0; i < maxD; i++) for (var j = 0; j < nb; j++) if (i < blocks[j].d.length) out.push(blocks[j].d[i]);
    for (i = 0; i < ecLen; i++) for (j = 0; j < nb; j++) out.push(blocks[j].e[i]);
    return out;
  }

  function maskFn(m, x, y) {
    switch (m) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
      case 5: return x * y % 2 + x * y % 3 === 0;
      case 6: return (x * y % 2 + x * y % 3) % 2 === 0;
      default: return ((x + y) % 2 + x * y % 3) % 2 === 0;
    }
  }

  function penalty(m, size) {
    var score = 0, x, y, run, dark = 0;
    function line(get) {
      var s = 0, i, cur = get(0), r = 1;
      for (i = 1; i < size; i++) {
        if (get(i) === cur) r++;
        else { if (r >= 5) s += 3 + r - 5; cur = get(i); r = 1; }
      }
      if (r >= 5) s += 3 + r - 5;
      // finder-like 1011101 with 4 light modules on a side
      var str = '';
      for (i = 0; i < size; i++) str += get(i) ? '1' : '0';
      var re = /(?=(00001011101|10111010000))/g, mt;
      while ((mt = re.exec(str))) s += 40, re.lastIndex = mt.index + 1;
      return s;
    }
    for (y = 0; y < size; y++) score += line(function (i) { return m[y][i]; });
    for (x = 0; x < size; x++) score += line(function (i) { return m[i][x]; });
    for (y = 0; y < size - 1; y++) for (x = 0; x < size - 1; x++) {
      var c = m[y][x];
      if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) score += 3;
    }
    for (y = 0; y < size; y++) for (x = 0; x < size; x++) if (m[y][x]) dark++;
    var total = size * size;
    score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
    return score;
  }

  function build(bytes, v, ecc) {
    var size = v * 4 + 17, x, y, i;
    var mod = [], fn = [];
    for (y = 0; y < size; y++) { mod.push([]); fn.push([]); for (x = 0; x < size; x++) { mod[y].push(false); fn[y].push(false); } }
    function set(px, py, dark) { mod[py][px] = !!dark; fn[py][px] = true; }
    // timing
    for (i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    // finders + separators
    function finder(cx, cy) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var px = cx + dx, py = cy + dy;
        if (px < 0 || py < 0 || px >= size || py >= size) continue;
        var d = Math.max(Math.abs(dx), Math.abs(dy));
        set(px, py, d !== 2 && d !== 4);
      }
    }
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    // alignment
    var ap = alignPositions(v);
    for (var a = 0; a < ap.length; a++) for (var b = 0; b < ap.length; b++) {
      if ((a === 0 && b === 0) || (a === 0 && b === ap.length - 1) || (a === ap.length - 1 && b === 0)) continue;
      for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++)
        set(ap[a] + dx, ap[b] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
    function drawFormat(mask) {
      var d = FORMAT_BITS[ecc] << 3 | mask, rem = d;
      for (var k = 0; k < 10; k++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      var bits = ((d << 10) | rem) ^ 0x5412;
      function bit(n) { return (bits >>> n) & 1; }
      for (k = 0; k <= 5; k++) set(8, k, bit(k));
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (k = 9; k < 15; k++) set(14 - k, 8, bit(k));
      for (k = 0; k < 8; k++) set(size - 1 - k, 8, bit(k));
      for (k = 8; k < 15; k++) set(8, size - 15 + k, bit(k));
      set(8, size - 8, true);
    }
    drawFormat(0);
    if (v >= 7) {
      var rem = v;
      for (i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
      var vb = v << 12 | rem;
      for (i = 0; i < 18; i++) {
        var bt = (vb >>> i) & 1, p = size - 11 + i % 3, q = Math.floor(i / 3);
        set(p, q, bt); set(q, p, bt);
      }
    }
    // place data
    var cw = buildCodewords(bytes, v, ecc), idx = 0, nbits = cw.length * 8;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) for (var j = 0; j < 2; j++) {
        x = right - j;
        var up = ((right + 1) & 2) === 0;
        y = up ? size - 1 - vert : vert;
        if (!fn[y][x] && idx < nbits) {
          mod[y][x] = ((cw[idx >>> 3] >>> (7 - (idx & 7))) & 1) === 1;
          idx++;
        }
      }
    }
    // choose mask
    var best = -1, bestScore = Infinity, bestMat = null;
    for (var m = 0; m < 8; m++) {
      var t = [];
      for (y = 0; y < size; y++) {
        t.push(mod[y].slice());
        for (x = 0; x < size; x++) if (!fn[y][x] && maskFn(m, x, y)) t[y][x] = !t[y][x];
      }
      // apply format info for this mask before scoring
      var saved = mod; mod = t; drawFormat(m); mod = saved;
      var s = penalty(t, size);
      if (s < bestScore) { bestScore = s; best = m; bestMat = t; }
    }
    return bestMat;
  }

  function matrix(text, ecc) {
    ecc = String(ecc || 'M').toUpperCase();
    if (!EC_PER_BLOCK[ecc]) throw new Error('QR: invalid ecc level "' + ecc + '" (use L, M, Q or H)');
    var bytes = utf8(String(text));
    for (var v = 1; v <= MAX_VERSION; v++) {
      var cap = Math.floor(rawModules(v) / 8) - EC_PER_BLOCK[ecc][v - 1] * NUM_BLOCKS[ecc][v - 1];
      var need = Math.ceil((4 + (v < 10 ? 8 : 16) + bytes.length * 8) / 8);
      if (need <= cap) return build(bytes, v, ecc);
    }
    throw new Error('QR: text too long (' + bytes.length + ' bytes) for version ' + MAX_VERSION + ' at ECC ' + ecc);
  }

  function svg(text, opts) {
    opts = opts || {};
    var size = opts.size || 240, margin = opts.margin == null ? 4 : opts.margin;
    var m = matrix(text, opts.ecc || 'M'), n = m.length, dim = n + margin * 2;
    var d = '';
    for (var y = 0; y < n; y++) {
      var x = 0;
      while (x < n) {
        if (m[y][x]) {
          var s = x; while (x < n && m[y][x]) x++;
          d += 'M' + (s + margin) + ' ' + (y + margin) + 'h' + (x - s) + 'v1h-' + (x - s) + 'z';
        } else x++;
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size +
      '" viewBox="0 0 ' + dim + ' ' + dim + '" shape-rendering="crispEdges" role="img" aria-label="QR code">' +
      '<rect width="' + dim + '" height="' + dim + '" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
  }

  var QR = { svg: svg, matrix: matrix };
  if (typeof module !== 'undefined' && module.exports) module.exports = QR;
  if (typeof window !== 'undefined') window.QR = QR;
  else if (root) root.QR = QR;
})(typeof globalThis !== 'undefined' ? globalThis : this);
