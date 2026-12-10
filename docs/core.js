/* Champions battle assist: shared battle logic for the Android overlay.
   Sets, auto weather, 1:1 duels, pick advice for me and pick prediction for the opponent.
   Needs window.Eng (engine.js) initialised with the same data. */
(function () {
'use strict';
var FIRST_TURN_ONLY = {'Fake Out': 1, 'First Impression': 1};
var WEATHER_AB = {'Drought': 'Sun', 'Drizzle': 'Rain', 'Sand Stream': 'Sand', 'Snow Warning': 'Snow'};
var TERRAIN_AB = {'Electric Surge': 'Electric', 'Grassy Surge': 'Grassy', 'Psychic Surge': 'Psychic', 'Misty Surge': 'Misty'};

function create(data) {
  var D = data.dict, BY = {}, IDX = {moves: {}, items: {}, abilities: {}, natures: {}};
  data.mons.forEach(function (m) { BY[m.id] = m; });
  ['moves', 'items', 'abilities', 'natures'].forEach(function (k) { D[k].forEach(function (r, i) { IDX[k][r[0]] = i; }); });
  var ko = {
    move: function (en) { var i = IDX.moves[en]; return i == null ? en : D.moves[i][1]; },
    item: function (en) { var i = IDX.items[en]; return i == null ? (en || '') : D.items[i][1]; },
    ability: function (en) { var i = IDX.abilities[en]; return i == null ? (en || '') : D.abilities[i][1]; },
    nature: function (en) { var i = IDX.natures[en]; return i == null ? (en || '') : D.natures[i][1]; },
    type: function (t) { return (data.types && data.types[t]) || t; },
  };
  function usageOf(m, fmt) { return m[fmt] || m.s || m.d || null; }
  function megaIndexForItem(m, item) {
    if (!m.mg || !item) return 0;
    for (var k = 0; k < m.mg.length; k++) if (D.items[m.mg[k].st][0] === item) return k + 1;
    return 0;
  }
  function presetSet(id, pi, fmt) {
    var m = BY[id], u = usageOf(m, fmt);
    if (!u || !u.ps.length) return {id: id, f: 0, item: null, ability: m.ab.length ? D.abilities[m.ab[0]][0] : null, nature: 'Serious', sp: [0, 0, 0, 0, 0, 0], moves: [], est: 1, boosts: {}, status: '', hp: 100};
    var p = u.ps[Math.min(pi || 0, u.ps.length - 1)];
    return {id: id, f: p.f || 0, item: p.i != null ? D.items[p.i][0] : null, ability: D.abilities[p.a][0], nature: D.natures[p.n][0],
      sp: p.s.slice(), moves: p.m.map(function (x) { return D.moves[x][0]; }), est: p.e, boosts: {}, status: '', hp: 100};
  }
  function teamSet(t, megaOn) {
    if (!t || !BY[t.id]) return null;
    var m = BY[t.id], f = megaIndexForItem(m, t.item);
    return {id: t.id, f: megaOn === false ? 0 : f, item: t.item, ability: t.ability, nature: t.nature, sp: (t.sp || [0, 0, 0, 0, 0, 0]).slice(), moves: (t.moves || []).slice(), boosts: {}, status: '', hp: 100};
  }
  function formKo(s) { var m = BY[s.id]; return s.f && m.mg && m.mg[s.f - 1] ? m.mg[s.f - 1].ko : m.ko; }
  /* attacking moves an opponent is likely to have: usage order, then the preset's */
  function likelyMoves(id, pi, fmt, revealed) {
    var m = BY[id], u = usageOf(m, fmt), s = presetSet(id, pi, fmt), seen = {}, out = [];
    function add(en, pct, rev) {
      if (seen[en]) { if (rev) seen[en].rev = true; return; }
      var row = Eng.moveRow(en); if (!row) return;
      var x = {en: en, pct: pct, rev: !!rev, status: row[3] === 'X'}; seen[en] = x; out.push(x);
    }
    (revealed || []).forEach(function (en) { add(en, null, true); });
    if (u) u.mv.forEach(function (p) { add(D.moves[p[0]][0], p[1]); });
    s.moves.forEach(function (en) { add(en, null); });
    out.forEach(function (x) { if (x.pct == null && u) { var hit = u.mv.find(function (p) { return D.moves[p[0]][0] === x.en; }); if (hit) x.pct = hit[1]; } });
    return out;
  }
  function topItems(id, fmt, n) {
    var u = usageOf(BY[id], fmt); if (!u) return [];
    return u.it.slice(0, n || 4).map(function (p) { return {en: D.items[p[0]][0], ko: D.items[p[0]][1], pct: p[1]}; });
  }
  function fieldFor(base, my, op) {
    base = base || {};
    var out = {weather: base.weather === 'auto' ? '' : (base.weather || ''), terrain: base.terrain === 'auto' ? '' : (base.terrain || ''),
      doubles: !!base.doubles, my: base.my || {}, opp: base.opp || {}, crit: !!base.crit, tr: !!base.tr, why: ''};
    var autoW = !base.weather || base.weather === 'auto', autoT = !base.terrain || base.terrain === 'auto';
    if (my && op && (autoW || autoT)) {
      var aMy = Eng.abilityOf(my), aOp = Eng.abilityOf(op);
      var sMy = Eng.speed(my, out.my, {}), sOp = Eng.speed(op, out.opp, {});
      var order = sMy >= sOp ? [[my, aMy], [op, aOp]] : [[op, aOp], [my, aMy]];
      order.forEach(function (o) {
        if (autoW && WEATHER_AB[o[1]]) { out.weather = WEATHER_AB[o[1]]; out.why = formKo(o[0]) + ' ' + ko.ability(o[1]); }
        if (autoT && TERRAIN_AB[o[1]]) { out.terrain = TERRAIN_AB[o[1]]; }
      });
    }
    return out;
  }
  var cache = {};
  function dmg(att, def, move, mine, field) {
    var key = JSON.stringify([att, def, move, mine, field]);
    if (cache[key] !== undefined) return cache[key];
    var r;
    try { r = Eng.damage(att, def, move, field, mine, {crit: field && field.crit}); } catch (e) { r = {err: e.message}; }
    cache[key] = r; return r;
  }
  function clearCache() { cache = {}; }
  /* deterministic 1:1 simulation with average rolls; score in [-1, 1] from my side */
  function duel(my, op, field) {
    var myMv = (my.moves || []).map(function (en) { var r = dmg(my, op, en, true, field); return r && !r.err && r.max ? {en: en, avg: (r.p1 + r.p2) / 2, prio: r.prio, r: r} : null; }).filter(Boolean);
    var opMv = (op.__moves || op.moves || []).map(function (en) { var r = dmg(op, my, en, false, field); return r && !r.err && r.max ? {en: en, avg: (r.p1 + r.p2) / 2, prio: r.prio, r: r} : null; }).filter(Boolean);
    var sMy = Eng.speed(my, field.my, field), sOp = Eng.speed(op, field.opp, field);
    function run(myFirstOnTie) {
      var a = my.hp || 100, b = op.hp || 100, turn = 0;
      function pick(list, hpLeft, t) {
        var ok = list.filter(function (x) { return !(t > 1 && FIRST_TURN_ONLY[x.en]); });
        var kill = ok.filter(function (x) { return x.prio > 0 && x.avg >= hpLeft; }).sort(function (x, y) { return y.avg - x.avg; })[0];
        return kill || ok.slice().sort(function (x, y) { return y.avg - x.avg; })[0] || null;
      }
      while (turn < 8 && a > 0 && b > 0) {
        turn++;
        var mm = pick(myMv, b, turn), om = pick(opMv, a, turn);
        if (!mm && !om) break;
        var pm = mm ? mm.prio : -9, po = om ? om.prio : -9, meFirst;
        if (pm !== po) meFirst = pm > po;
        else if (sMy !== sOp) meFirst = field.tr ? sMy < sOp : sMy > sOp;
        else meFirst = myFirstOnTie;
        if (meFirst) { if (mm) b -= mm.avg; if (b > 0 && om) a -= om.avg; }
        else { if (om) a -= om.avg; if (a > 0 && mm) b -= mm.avg; }
      }
      if (b <= 0 && a > 0) return 0.5 + 0.5 * a / 100;
      if (a <= 0 && b > 0) return -(0.5 + 0.5 * b / 100);
      return ((100 - b) - (100 - a)) / 200;
    }
    var score = sMy === sOp ? (run(true) + run(false)) / 2 : run(true);
    function best(l) { return l.slice().sort(function (x, y) { return y.avg - x.avg; })[0]; }
    return {score: score, my: best(myMv), op: best(opMv), sMy: sMy, sOp: sOp};
  }
  /* mine: [set|null] x6, opps: [{set, ...}|null] x6 */
  function matrix(mine, opps, baseField) {
    return mine.map(function (a) {
      return opps.map(function (b) { return (a && b) ? duel(a, b, fieldFor(baseField, a, b)) : null; });
    });
  }
  function combos(arr, k) {
    var out = [];
    (function rec(start, cur) {
      if (cur.length === k) { out.push(cur.slice()); return; }
      for (var i = start; i < arr.length; i++) { cur.push(arr[i]); rec(i + 1, cur); cur.pop(); }
    })(0, []);
    return out;
  }
  /* my side: best k of 6 against the opponent's six */
  function recommend(M, k) {
    var myIdx = [], opIdx = [];
    M.forEach(function (row, i) { if (row.some(Boolean)) myIdx.push(i); });
    if (!M.length) return [];
    M[myIdx[0] || 0].forEach(function (c, j) { if (c) opIdx.push(j); });
    if (myIdx.length < k || !opIdx.length) return [];
    var w = {};
    opIdx.forEach(function (j) { var beats = myIdx.filter(function (i) { return M[i][j].score < -0.1; }).length; w[j] = 1 + 0.6 * beats / myIdx.length; });
    var W = opIdx.reduce(function (a, j) { return a + w[j]; }, 0);
    return combos(myIdx, k).map(function (c) {
      var a = {};
      opIdx.forEach(function (j) { a[j] = Math.max.apply(null, c.map(function (i) { return M[i][j].score; })); });
      var mean = opIdx.reduce(function (s, j) { return s + w[j] * a[j]; }, 0) / W;
      var worst = Math.min.apply(null, opIdx.map(function (j) { return a[j]; }));
      var lead = c.slice().sort(function (x, y) {
        return opIdx.reduce(function (s, j) { return s + w[j] * M[y][j].score; }, 0) - opIdx.reduce(function (s, j) { return s + w[j] * M[x][j].score; }, 0);
      })[0];
      return {c: c, lead: lead, a: a, score: mean + 0.35 * worst};
    }).sort(function (x, y) { return y.score - x.score; }).slice(0, 3);
  }
  /* opponent side: how likely each of their six is to be brought, and to lead.
     A rational opponent brings what beats my visible six; popular picks get a small prior. */
  function predictPicks(M, oppIds, k, fmt) {
    var myIdx = [], opIdx = [];
    M.forEach(function (row, i) { if (row.some(Boolean)) myIdx.push(i); });
    oppIds.forEach(function (id, j) { if (id) opIdx.push(j); });
    if (!opIdx.length) return null;
    var score = {};
    opIdx.forEach(function (j) {
      var th = myIdx.length ? myIdx.reduce(function (s, i) { return s + (M[i][j] ? -M[i][j].score : 0); }, 0) / myIdx.length : 0;
      var m = BY[oppIds[j]], u = usageOf(m, fmt), rk = u && u.rank ? u.rank : 260;
      var prior = 1 - Math.log(rk) / Math.log(300);
      score[j] = th + 0.45 * prior;
    });
    var kk = Math.min(k, opIdx.length), cs = combos(opIdx, kk), tau = 0.22;
    var vals = cs.map(function (c) {
      var base = c.reduce(function (s, j) { return s + score[j]; }, 0) / kk;
      var cover = myIdx.length ? Math.min.apply(null, myIdx.map(function (i) { return Math.max.apply(null, c.map(function (j) { return M[i][j] ? -M[i][j].score : 0; })); })) : 0;
      return base + 0.5 * cover;
    });
    var mx = Math.max.apply(null, vals), z = 0;
    var ws = vals.map(function (v) { var e = Math.exp((v - mx) / tau); z += e; return e; });
    var pick = {}, lead = {};
    opIdx.forEach(function (j) { pick[j] = 0; });
    cs.forEach(function (c, n) { c.forEach(function (j) { pick[j] += ws[n] / z; }); });
    var lz = 0;
    opIdx.forEach(function (j) { lead[j] = pick[j] * Math.exp(score[j] / 0.3); lz += lead[j]; });
    opIdx.forEach(function (j) { lead[j] = lz ? lead[j] / lz : 0; });
    var best = cs[vals.indexOf(mx)];
    return {pick: pick, lead: lead, likely: best, score: score};
  }
  function candidates(fmt) {
    return data.mons.map(function (m) {
      var u = usageOf(m, fmt), rk = u && u.rank;
      return {id: m.id, t: m.t, prior: rk ? Math.max(0, 1 - Math.log(rk) / Math.log(300)) : 0.03};
    });
  }
  return {data: data, D: D, BY: BY, IDX: IDX, ko: ko, usageOf: usageOf, megaIndexForItem: megaIndexForItem, presetSet: presetSet, teamSet: teamSet,
    formKo: formKo, likelyMoves: likelyMoves, topItems: topItems, fieldFor: fieldFor, dmg: dmg, clearCache: clearCache, duel: duel,
    matrix: matrix, recommend: recommend, predictPicks: predictPicks, candidates: candidates};
}
window.Core = {create: create};
})();
