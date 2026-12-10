/* Champions battle assist: reads the game screen from on-device OCR lines.
   Input frame: {w, h, lines: [{t: text, b: [x0, y0, x1, y1]}]} in screen pixels.
   Output: what is on screen (team preview, move menu, active Pokémon, battle messages, HP). */
(function () {
'use strict';
function norm(s) { return String(s || '').replace(/[^0-9A-Za-z가-힣]/g, ''); }
function baseKo(ko) { return String(ko).replace(/\(.*?\)/g, '').replace(/^(알로라|가라르|히스이|팔데아)\s*/, '').replace(/\s+/g, ''); }
function lev(a, b) {
  if (a === b) return 0;
  var m = a.length, n = b.length; if (!m) return n; if (!n) return m;
  var prev = [], cur = [], i, j;
  for (j = 0; j <= n; j++) prev[j] = j;
  for (i = 1; i <= m; i++) {
    cur = [i];
    for (j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
/* fuzzy equality tuned for short Korean names: one wrong character allowed from 4 characters up */
function close(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  var L = Math.max(a.length, b.length);
  if (L < 4 || Math.abs(a.length - b.length) > 1) return false;
  return lev(a, b) <= 1;
}
/* text: a whole OCR line; keys: {key: value}; returns the value whose key is in the line */
function findIn(text, keys) {
  var t = norm(text); if (!t) return null;
  if (keys[t] !== undefined) return {v: keys[t], k: t, whole: true};
  var best = null;
  Object.keys(keys).forEach(function (k) {
    if (k.length < 2) return;
    if (t.indexOf(k) >= 0) { if (!best || k.length > best.k.length) best = {v: keys[k], k: k, whole: false}; }
  });
  if (best) return best;
  Object.keys(keys).forEach(function (k) { if (!best && close(t, k)) best = {v: keys[k], k: k, whole: true}; });
  return best;
}

function create(core) {
  var D = core.D, BY = core.BY;
  var MOVE_KEYS = {};
  D.moves.forEach(function (r) { MOVE_KEYS[norm(r[1])] = r[0]; });
  function teamKeys(ids) {
    var keys = {};
    ids.forEach(function (id, i) { if (!id || !BY[id]) return; keys[norm(baseKo(BY[id].ko))] = i; });
    return keys;
  }
  /* ctx: {my: [ids x6], opp: [ids x6], myMoves: [en...] of my active} */
  function parse(fr, ctx) {
    var W = fr.w, H = fr.h, out = {preview: false, moveMenu: [], my: null, opp: null, events: [], myHP: null, oppHP: null, keyword: false};
    var myKeys = teamKeys(ctx.my || []), oppKeys = teamKeys(ctx.opp || []);
    var myMoveKeys = {};
    (ctx.myMoves || []).forEach(function (en) { var i = core.IDX.moves[en]; if (i != null) myMoveKeys[norm(D.moves[i][1])] = en; });
    var leftMine = 0, seenMine = {}, msgs = [];
    fr.lines.forEach(function (ln) {
      var t = ln.t || '', b = ln.b, cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
      if (/선택|선출|고르/.test(t) || /[0-6]\s*\/\s*[346]\b/.test(t)) out.keyword = true;
      var isMsg = /의\s*\S+.*!|내보냈|보냈다|쓰러졌|메가진화|가랏|나와라/.test(t);
      if (isMsg) { msgs.push(ln); return; }
      var mv = findIn(t, myMoveKeys);
      if (mv && mv.whole !== false && norm(t).length <= mv.k.length + 4) { out.moveMenu.push({en: mv.v, b: b}); return; }
      var me = findIn(t, myKeys), op = findIn(t, oppKeys);
      if (me && !seenMine[me.v]) { seenMine[me.v] = 1; if (cx < W * 0.5) leftMine++; }
      // active name plates: the opponent's sits higher on screen than mine
      if (op && (!me || cy < H * 0.5)) { if (!out.opp || cy < out.opp.cy) out.opp = {i: op.v, b: b, cy: cy}; }
      else if (me) { if (!out.my || cy > out.my.cy) out.my = {i: me.v, b: b, cy: cy}; }
    });
    out.preview = leftMine >= 3 && out.moveMenu.length < 2;
    if (out.preview) { out.my = null; out.opp = null; }
    // HP numbers next to my name plate ("123/185") and a percentage next to theirs
    fr.lines.forEach(function (ln) {
      var t = ln.t || '', b = ln.b, cy = (b[1] + b[3]) / 2, m;
      if (out.my && (m = t.match(/(\d{1,3})\s*\/\s*(\d{1,3})/)) && Math.abs(cy - out.my.cy) < H * 0.12) {
        var cur = +m[1], max = +m[2]; if (max >= 50 && cur <= max) out.myHP = {cur: cur, max: max, pct: Math.max(1, Math.round(cur / max * 100))};
      }
      if (out.opp && (m = t.match(/(\d{1,3})\s*%/)) && Math.abs(cy - out.opp.cy) < H * 0.12) {
        var p = +m[1]; if (p <= 100) out.oppHP = p;
      }
    });
    // battle log: "<Pokémon>의 <move>!" (an opponent's one starts with 상대)
    msgs.forEach(function (ln) {
      var t = ln.t.replace(/\s+/g, ' ').trim(), m = t.match(/^(.*)의\s*([^!！]+)[!！]?\s*$/);
      if (m) {
        var who = m[1].trim(), moveTxt = m[2].trim();
        var mv = findIn(moveTxt, MOVE_KEYS);
        if (mv && (norm(moveTxt) === mv.k || close(norm(moveTxt), mv.k))) {
          var oppSide = /^상대/.test(who), name = who.replace(/^상대(의)?\s*/, '');
          var hit = oppSide ? findIn(name, oppKeys) : (findIn(name, myKeys) || findIn(name, oppKeys));
          if (hit) {
            var side = oppSide ? 'opp' : (findIn(name, myKeys) ? 'my' : 'opp');
            out.events.push({kind: 'move', side: side, i: hit.v, move: mv.v, key: side + hit.v + mv.v});
          }
        }
        return;
      }
      if (/내보냈|보냈다|가랏|나와라/.test(t)) {
        var o = /상대|트레이너/.test(t) || !findIn(t, myKeys) ? findIn(t.replace(/^.*?(는|은)\s*/, ''), oppKeys) : null;
        if (o) out.events.push({kind: 'send', side: 'opp', i: o.v, key: 'send' + o.v});
      }
      if (/메가진화/.test(t)) {
        var mo = /^상대/.test(t) ? findIn(t, oppKeys) : (findIn(t, myKeys) ? null : findIn(t, oppKeys));
        var mm = !/^상대/.test(t) ? findIn(t, myKeys) : null;
        if (mo) out.events.push({kind: 'mega', side: 'opp', i: mo.v, key: 'mega-opp' + mo.v});
        if (mm) out.events.push({kind: 'mega', side: 'my', i: mm.v, key: 'mega-my' + mm.v});
      }
    });
    return out;
  }
  return {parse: parse, norm: norm, baseKo: baseKo};
}
window.Screen = {create: create, lev: lev};
})();
