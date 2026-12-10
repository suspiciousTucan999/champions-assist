/* Champions battle assist: team-preview screenshot recognition.
   Finds the opponent's six crimson cards, reads the two type icons on each card
   by colour, and compares the sprite with what was learned from earlier
   confirmations on this device. Everything runs locally in the browser. */
(function () {
'use strict';
var TYPE_HEX = {
  Normal: '#9FA19F', Fire: '#E62829', Water: '#2980EF', Electric: '#FAC000', Grass: '#3FA129', Ice: '#3DCEF3',
  Fighting: '#FF8000', Poison: '#9141CB', Ground: '#915121', Flying: '#81B9EF', Psychic: '#EF4179', Bug: '#91A119',
  Rock: '#AFA981', Ghost: '#704170', Dragon: '#5060E1', Dark: '#624D4E', Steel: '#60A1B8', Fairy: '#EF70EF'
};
var TYPES = Object.keys(TYPE_HEX);

function hexRgb(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
function lin(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
function lab(r, g, b) {
  var R = lin(r), G = lin(g), B = lin(b);
  var x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047, y = R * 0.2126 + G * 0.7152 + B * 0.0722, z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  var f = function (t) { return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116; };
  var fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
function dE(a, b) { var x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2]; return Math.sqrt(x * x + y * y + z * z); }
function hsv(r, g, b) {
  var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, h = 0;
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return [h, mx ? d / mx : 0, mx / 255];
}

var PALETTE = {};
TYPES.forEach(function (t) { var c = hexRgb(TYPE_HEX[t]); PALETTE[t] = lab(c[0], c[1], c[2]); });

/* ---------- image loading ---------- */
function toCanvas(src, targetH) {
  var w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
  var scale = Math.min(1, targetH / h);
  if (h < targetH) scale = targetH / h;
  var cw = Math.round(w * scale), ch = Math.round(h * scale);
  var cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  var cx = cv.getContext('2d', {willReadFrequently: true});
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(src, 0, 0, cw, ch);
  return cv;
}
function loadFile(file) {
  if (window.createImageBitmap) {
    return createImageBitmap(file).catch(function () { return loadViaImg(file); });
  }
  return loadViaImg(file);
}
function loadViaImg(file) {
  return new Promise(function (res, rej) {
    var url = URL.createObjectURL(file), im = new Image();
    im.onload = function () { res(im); setTimeout(function () { URL.revokeObjectURL(url); }, 1000); };
    im.onerror = function () { rej(new Error('이미지를 열 수 없어요')); };
    im.src = url;
  });
}

/* ---------- card detection ---------- */
function isCrimson(r, g, b) {
  var v = hsv(r, g, b);
  return (v[0] >= 325 || v[0] <= 12) && v[1] >= 0.42 && v[2] >= 0.22 && v[2] <= 0.9;
}
function runs(arr, thr, minLen) {
  var out = [], s = -1;
  for (var i = 0; i <= arr.length; i++) {
    var on = i < arr.length && arr[i] >= thr;
    if (on && s < 0) s = i;
    if (!on && s >= 0) { if (i - s >= minLen) out.push([s, i]); s = -1; }
  }
  return out;
}
/* Returns six card rectangles (top to bottom) or null. rect = [x0, y0, x1, y1] in canvas pixels. */
function detectCards(img, W, H, region) {
  var d = img.data;
  var xs = region ? Math.round(region[0] * W) : Math.round(W * 0.55), xe = region ? Math.round(region[2] * W) : W;
  var ys = region ? Math.round(region[1] * H) : 0, ye = region ? Math.round(region[3] * H) : H;
  var col = new Array(W).fill(0);
  for (var y = ys; y < ye; y += 2) for (var x = xs; x < xe; x++) {
    var i = (y * W + x) * 4;
    if (isCrimson(d[i], d[i + 1], d[i + 2])) col[x]++;
  }
  var win = Math.max(1, Math.round(W * 0.012)), sm = new Array(W).fill(0);
  for (var xx = xs; xx < xe; xx++) {
    var acc = 0, cnt = 0;
    for (var k = -win; k <= win; k++) { var q = xx + k; if (q >= xs && q < xe) { acc += col[q]; cnt++; } }
    sm[xx] = acc / cnt;
  }
  var colMax = Math.max.apply(null, sm.slice(xs, xe));
  if (colMax < (ye - ys) / 2 * 0.08) return null;
  var colN = sm.map(function (c) { return c / colMax; });
  var cr = runs(colN, 0.35, Math.max(6, W * 0.03));
  if (!cr.length) return null;
  cr.sort(function (a, b) { return (b[1] - b[0]) - (a[1] - a[0]); });
  var x0 = cr[0][0], x1 = cr[0][1];
  if (window.Recog && window.Recog.debug) window.Recog.debug.col = {colMax: colMax, runs: cr.slice(0, 4)};
  var row = new Array(H).fill(0);
  for (y = ys; y < ye; y++) {
    var c = 0;
    for (x = x0; x < x1; x += 2) { i = (y * W + x) * 4; if (isCrimson(d[i], d[i + 1], d[i + 2])) c++; }
    row[y] = c / ((x1 - x0) / 2);
  }
  var rr = runs(row, 0.3, Math.max(5, H * 0.02));
  // a sprite can split one card into two runs; join them only when the result
  // still looks like one card (cards themselves sit very close together)
  var hts = rr.map(function (r) { return r[1] - r[0]; }).sort(function (a, b) { return a - b; });
  var typical = hts.length ? hts[hts.length >> 1] : 0;
  var merged = [];
  rr.forEach(function (r) {
    var last = merged[merged.length - 1];
    if (last && r[0] - last[1] <= Math.max(2, H * 0.004) && (r[1] - last[0]) <= typical * 1.3) last[1] = r[1]; else merged.push(r.slice());
  });
  if (window.Recog && window.Recog.debug) window.Recog.debug.rows = {raw: rr, merged: merged};
  if (merged.length < 6) return null;
  // pick six consecutive runs with the most similar heights
  var best = null;
  for (var s = 0; s + 6 <= merged.length; s++) {
    var hs = merged.slice(s, s + 6).map(function (r) { return r[1] - r[0]; });
    var med = hs.slice().sort(function (a, b) { return a - b; })[3];
    var dev = hs.reduce(function (a, h) { return a + Math.abs(h - med) / med; }, 0);
    if (!best || dev < best.dev) best = {s: s, dev: dev};
  }
  if (!best || best.dev > 1.6) return null;
  return merged.slice(best.s, best.s + 6).map(function (r) { return [x0, r[0], x1, r[1]]; });
}

/* ---------- per-card features ---------- */
function median(arr) { if (!arr.length) return 0; var a = arr.slice().sort(function (x, y) { return x - y; }); return a[a.length >> 1]; }

function cardBg(img, W, rect) {
  var d = img.data, R = [], G = [], B = [];
  for (var y = rect[1]; y < rect[3]; y += 2) for (var x = rect[0]; x < rect[2]; x += 2) {
    var i = (y * W + x) * 4;
    if (isCrimson(d[i], d[i + 1], d[i + 2])) { R.push(d[i]); G.push(d[i + 1]); B.push(d[i + 2]); }
  }
  var rgb = [median(R), median(G), median(B)];
  return {rgb: rgb, lab: lab(rgb[0], rgb[1], rgb[2])};
}

function de94(m, r) {
  // CIE94: hue matters more than saturation, so a washed-out screenshot still matches
  var C1 = Math.sqrt(r[1] * r[1] + r[2] * r[2]), C2 = Math.sqrt(m[1] * m[1] + m[2] * m[2]);
  var dL = (r[0] - m[0]) / 1.6, dC = C1 - C2, da = r[1] - m[1], db = r[2] - m[2];
  var dH2 = Math.max(0, da * da + db * db - dC * dC);
  var sC = 1 + 0.045 * C1, sH = 1 + 0.015 * C1;
  return Math.sqrt(dL * dL + (dC / sC) * (dC / sC) + dH2 / (sH * sH));
}
function dominant(labs) {
  // two-cluster k-means; the bigger cluster is the icon colour, the smaller one its symbol
  if (labs.length < 6) return labs[0] || [0, 0, 0];
  var a = labs[0], b = labs[0];
  labs.forEach(function (v) { if (v[0] > b[0]) b = v; if (v[0] < a[0]) a = v; });
  var ca = a.slice(), cb = b.slice(), na = 0, nb = 0;
  for (var it = 0; it < 8; it++) {
    var sa = [0, 0, 0], sb = [0, 0, 0]; na = 0; nb = 0;
    labs.forEach(function (v) {
      if (dE(v, ca) <= dE(v, cb)) { sa[0] += v[0]; sa[1] += v[1]; sa[2] += v[2]; na++; }
      else { sb[0] += v[0]; sb[1] += v[1]; sb[2] += v[2]; nb++; }
    });
    if (na) ca = [sa[0] / na, sa[1] / na, sa[2] / na];
    if (nb) cb = [sb[0] / nb, sb[1] / nb, sb[2] / nb];
  }
  var white = function (c) { return c[0] > 78 && Math.sqrt(c[1] * c[1] + c[2] * c[2]) < 24; };
  var tot = na + nb;
  if (white(ca) && !white(cb) && nb >= tot * 0.12) return cb;
  if (white(cb) && !white(ca) && na >= tot * 0.12) return ca;
  return na >= nb ? ca : cb;
}
function readIcons(img, W, rect, bg, layout) {
  var d = img.data, w = rect[2] - rect[0], h = rect[3] - rect[1];
  var zx0 = rect[0] + Math.round(w * layout.icon[0]), zx1 = rect[0] + Math.round(w * layout.icon[2]);
  var zy0 = rect[1] + Math.round(h * layout.icon[1]), zy1 = rect[1] + Math.round(h * layout.icon[3]);
  var zw = zx1 - zx0, zh = zy1 - zy0;
  if (zw < 4 || zh < 4) return [];
  var on = new Uint8Array(zw * zh), L = new Array(zw * zh);
  for (var y = 0; y < zh; y++) for (var x = 0; x < zw; x++) {
    var i = ((zy0 + y) * W + zx0 + x) * 4, v = lab(d[i], d[i + 1], d[i + 2]);
    L[y * zw + x] = v;
    on[y * zw + x] = dE(v, bg.lab) > 26 ? 1 : 0;
  }
  var colCount = [], rowCount = [];
  for (x = 0; x < zw; x++) { var c = 0; for (y = 0; y < zh; y++) c += on[y * zw + x]; colCount.push(c / zh); }
  var blobs = runs(colCount, 0.3, Math.max(3, zw * 0.12));
  if (!blobs.length) return [];
  var bx0 = blobs[0][0], bx1 = blobs[blobs.length - 1][1];
  for (y = 0; y < zh; y++) { c = 0; for (x = bx0; x < bx1; x++) c += on[y * zw + x]; rowCount.push(c / Math.max(1, bx1 - bx0)); }
  var rr = runs(rowCount, 0.35, Math.max(3, zh * 0.2));
  if (!rr.length) return [];
  rr.sort(function (a, b) { return (b[1] - b[0]) - (a[1] - a[0]); });
  var iy0 = rr[0][0], iy1 = rr[0][1], ih = iy1 - iy0;
  // icons are squares: a run much wider than tall is two icons touching
  var parts = [];
  blobs.forEach(function (b) {
    var bw = b[1] - b[0];
    if (bw > ih * 1.45) { var mid = b[0] + Math.round(bw / 2); parts.push([b[0], mid - 1], [mid + 1, b[1]]); }
    else if (bw >= ih * 0.45) parts.push(b);
  });
  return parts.slice(0, 2).map(function (b) {
    var labs = [];
    var pad = Math.max(1, Math.round((b[1] - b[0]) * 0.12));
    for (var y = iy0 + pad; y < iy1 - pad; y++) for (var x = b[0] + pad; x < b[1] - pad; x++) {
      if (!on[y * zw + x]) continue;
      labs.push(L[y * zw + x]);
    }
    return {lab: dominant(labs), n: labs.length};
  });
}

function classifyType(labv, learned) {
  var scored = TYPES.map(function (t) {
    var ref = learned && learned[t] ? learned[t] : PALETTE[t];
    return {t: t, d: de94(labv, ref)};
  }).sort(function (a, b) { return a.d - b.d; });
  var conf = Math.max(0, Math.min(1, (scored[1].d - scored[0].d) / Math.max(6, scored[1].d)));
  var z = 0, probs = {};
  scored.slice(0, 5).forEach(function (x) { var w = Math.exp(-(x.d - scored[0].d) / 3.5); probs[x.t] = w; z += w; });
  Object.keys(probs).forEach(function (t) { probs[t] = Math.round(probs[t] / z * 1000) / 1000; });
  return {t: scored[0].t, d: scored[0].d, conf: conf, alt: scored[1].t, probs: probs};
}

var HB = 12, SB = 2, VB = 3, GRID = 8;
function spriteFeature(img, W, rect, bg, layout) {
  var d = img.data, w = rect[2] - rect[0], h = rect[3] - rect[1];
  var x0 = rect[0] + Math.round(w * layout.sprite[0]), x1 = rect[0] + Math.round(w * layout.sprite[2]);
  var y0 = rect[1] + Math.round(h * layout.sprite[1]), y1 = rect[1] + Math.round(h * layout.sprite[3]);
  var hist = new Array(HB * SB * VB + 4).fill(0), pts = [], n = 0;
  var bx0 = 1e9, by0 = 1e9, bx1 = -1, by1 = -1;
  for (var y = y0; y < y1; y++) for (var x = x0; x < x1; x++) {
    var i = (y * W + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
    var L = lab(r, g, b);
    if (dE(L, bg.lab) < 22) continue;
    if (isCrimson(r, g, b) && dE(L, bg.lab) < 35) continue;
    var v = hsv(r, g, b);
    var bin;
    if (v[1] < 0.18) bin = HB * SB * VB + Math.min(3, Math.floor(v[2] * 4));
    else bin = (Math.floor(v[0] / (360 / HB)) % HB) * SB * VB + (v[1] < 0.5 ? 0 : 1) * VB + Math.min(VB - 1, Math.floor(v[2] * VB));
    hist[bin]++; n++;
    pts.push(x, y);
    if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
  }
  if (n < 20) return null;
  hist = hist.map(function (c) { return Math.round(c / n * 1000) / 1000; });
  var shape = new Array(GRID * GRID).fill(0), bw = Math.max(1, bx1 - bx0 + 1), bh = Math.max(1, by1 - by0 + 1);
  for (var k = 0; k < pts.length; k += 2) {
    var gx = Math.min(GRID - 1, Math.floor((pts[k] - bx0) / bw * GRID)), gy = Math.min(GRID - 1, Math.floor((pts[k + 1] - by0) / bh * GRID));
    shape[gy * GRID + gx]++;
  }
  var cell = (bw * bh) / (GRID * GRID);
  shape = shape.map(function (c) { return Math.round(Math.min(1, c / cell) * 100) / 100; });
  return {h: hist, s: shape, ar: Math.round(bw / bh * 100) / 100, fill: Math.round(n / ((x1 - x0) * (y1 - y0)) * 1000) / 1000};
}

function histSim(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += Math.min(a[i], b[i] || 0); return s; }
function shapeSim(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += Math.abs(a[i] - (b[i] || 0)); return 1 - s / a.length; }
function featSim(f, r) {
  if (!f || !r) return 0;
  var hs = histSim(f.h, r.h), ss = shapeSim(f.s, r.s), as = 1 - Math.min(1, Math.abs(f.ar - r.ar) / Math.max(f.ar, r.ar));
  return 0.55 * hs + 0.3 * ss + 0.15 * as;
}

/* ---------- matching ---------- */
function typeScore(detected, monTypes) {
  // detected icons carry a probability for each likely type; a species scores
  // by how well its own types explain both icons (in either order)
  if (!detected.length) return 0;
  var P = function (k, t) { return (detected[k].probs && detected[k].probs[t]) || 0; };
  if (detected.length === 2) {
    var best = Math.max(P(0, detected[0].t), 0.01) * Math.max(P(1, detected[1].t), 0.01);
    if (monTypes.length === 2) {
      var s1 = P(0, monTypes[0]) * P(1, monTypes[1]), s2 = P(0, monTypes[1]) * P(1, monTypes[0]) * 0.85;
      return Math.min(1.1, Math.max(s1, s2) / best) - 0.05;
    }
    return 0.25 * Math.max(P(0, monTypes[0]), P(1, monTypes[0])) - 0.1;
  }
  var top = Math.max(P(0, detected[0].t), 0.01);
  if (monTypes.length === 1) return P(0, monTypes[0]) / top;
  return 0.45 * Math.max(P(0, monTypes[0]), P(0, monTypes[1]) * 0.6) / top;
}

/* candidates: [{id, t:[types], prior: 0..1}], refs: {id: [feature...]}, seeds: {id: feature} */
function rank(card, candidates, refs, seeds) {
  var out = candidates.map(function (c) {
    var ts = typeScore(card.types, c.t);
    var rs = 0, rsBest = 0;
    (refs[c.id] || []).forEach(function (r) { rsBest = Math.max(rsBest, featSim(card.feat, r)); });
    if (rsBest) rs = Math.max(0, (rsBest - 0.55) / 0.45);
    var ss = seeds && seeds[c.id] && card.feat ? histSim(card.feat.h, seeds[c.id].h) : 0;
    var score = 3 * ts + 4.5 * rs + 1.2 * ss + 0.9 * c.prior;
    return {id: c.id, score: score, ts: ts, rs: rsBest, ss: ss};
  }).sort(function (a, b) { return b.score - a.score; });
  var top = out.slice(0, 6), mx = top[0] ? top[0].score : 0;
  var z = top.reduce(function (a, x) { return a + Math.exp((x.score - mx) * 2.2); }, 0) || 1;
  top.forEach(function (x) { x.p = Math.exp((x.score - mx) * 2.2) / z; });
  return top;
}

var DEFAULT_LAYOUT = {icon: [0.58, 0.06, 0.995, 0.56], sprite: [0.03, 0.04, 0.6, 0.97]};

/* Main entry. source: ImageBitmap/Image. opts: {region, layout, learnedTypes}. */
function analyze(source, opts) {
  opts = opts || {};
  var cv = toCanvas(source, 720);
  var W = cv.width, H = cv.height;
  var img = cv.getContext('2d', {willReadFrequently: true}).getImageData(0, 0, W, H);
  var rects = detectCards(img, W, H, opts.region);
  var how = 'auto';
  if (!rects && opts.region) {
    var r = opts.region, x0 = Math.round(r[0] * W), x1 = Math.round(r[2] * W), y0 = Math.round(r[1] * H), y1 = Math.round(r[3] * H), step = (y1 - y0) / 6;
    rects = [0, 1, 2, 3, 4, 5].map(function (k) { return [x0, Math.round(y0 + k * step), x1, Math.round(y0 + (k + 1) * step - step * 0.06)]; });
    how = 'region';
  }
  if (!rects) return {ok: false, W: W, H: H, canvas: cv};
  var layout = opts.layout || DEFAULT_LAYOUT;
  var cards = rects.map(function (rect) {
    var bg = cardBg(img, W, rect);
    var icons = readIcons(img, W, rect, bg, layout);
    var types = icons.filter(function (ic) { return ic.n > 12; }).map(function (ic) {
      var c = classifyType(ic.lab, opts.learnedTypes); c.lab = ic.lab.map(function (v) { return Math.round(v * 10) / 10; }); return c;
    });
    return {rect: rect, rel: [rect[0] / W, rect[1] / H, rect[2] / W, rect[3] / H], types: types, feat: spriteFeature(img, W, rect, bg, layout)};
  });
  return {ok: true, how: how, W: W, H: H, cards: cards, canvas: cv};
}

window.Recog = {analyze: analyze, rank: rank, loadFile: loadFile, featSim: featSim, TYPES: TYPES, TYPE_HEX: TYPE_HEX, DEFAULT_LAYOUT: DEFAULT_LAYOUT};
})();
