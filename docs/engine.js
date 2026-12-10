/* Champions battle assist: damage and speed engine.
   Wraps smogon/damage-calc (window.calc, MIT) in Champions mode (generation 0):
   level 50, IVs fixed, stat points (SP) instead of EVs. */
(function () {
'use strict';
var STAT = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
var C = null, GEN = null, DATA = null, BY = {}, D = null, COMPAT = false;

/* The GitHub build ships the newest damage-calc source, which knows every Pokémon
   and rule of the current regulation. The claude.ai preview loads the last npm
   release (0.12.0, Regulation M-C) instead; then the missing Pokémon and moves are
   taken from its generation 9 tables and a few M-D rule changes are applied here. */
function wrapTable(a, b) {
  var t = {get: function (id) { return a.get(id) || (b && b.get(id)); }};
  t[Symbol.iterator] = function () { return a[Symbol.iterator](); };
  return t;
}
function init(calcLib, data) {
  C = calcLib; DATA = data; D = data.dict;
  var g0 = C.Generations.get(0);
  COMPAT = !g0.species.get('heatran');
  if (COMPAT) {
    var g9 = C.Generations.get(9);
    GEN = {num: 0, abilities: wrapTable(g0.abilities, g9.abilities), items: wrapTable(g0.items, g9.items),
      moves: wrapTable(g0.moves, g9.moves), species: wrapTable(g0.species, g9.species), types: g0.types, natures: g0.natures};
  } else GEN = g0;
  BY = {};
  data.mons.forEach(function (m) { BY[m.id] = m; });
}

function mon(id) { return BY[id]; }
function moveRow(en) { var i = moveIndex(en); return i == null ? null : D.moves[i]; }
var MOVE_IX = null;
function moveIndex(en) {
  if (!MOVE_IX) { MOVE_IX = {}; D.moves.forEach(function (r, i) { MOVE_IX[r[0]] = i; }); }
  return MOVE_IX[en];
}

/* A "set" is plain data the app stores:
   {id, f (0 base / n = n-th mega), item, ability, nature, sp:[6], moves:[en x4],
    boosts:{atk,def,spa,spd,spe}, status:'', hp: percent 1-100} */
function speciesName(set, attacking) {
  var m = BY[set.id];
  if (!m) throw new Error('알 수 없는 포켓몬: ' + set.id);
  if (set.f && m.mg && m.mg[set.f - 1]) return m.mg[set.f - 1].en;
  if (m.af && attacking) return m.af;
  if (m.id === 'aegislash') return 'Aegislash-Shield';
  if (m.id === 'palafin') return 'Palafin-Hero';
  return m.en;
}
function abilityOf(set) {
  var m = BY[set.id];
  if (set.f && m.mg && m.mg[set.f - 1]) return D.abilities[m.mg[set.f - 1].ab[0]][0];
  return set.ability || (m.ab.length ? D.abilities[m.ab[0]][0] : undefined);
}
function itemOf(set) {
  var m = BY[set.id];
  if (set.f && m.mg && m.mg[set.f - 1]) return D.items[m.mg[set.f - 1].st][0];
  return set.item || undefined;
}

function makePokemon(set, attacking) {
  var evs = {};
  STAT.forEach(function (k, i) { evs[k] = Math.max(0, Math.min(32, (set.sp && set.sp[i]) || 0)); });
  var opts = {
    level: 50,
    nature: set.nature || 'Serious',
    evs: evs,
    item: itemOf(set),
    ability: abilityOf(set),
    boosts: Object.assign({}, set.boosts || {}),
    status: set.status || '',
  };
  if (set.abilityOn) opts.abilityOn = true;
  var p = new C.Pokemon(GEN, speciesName(set, attacking), opts);
  if (set.hp != null && set.hp < 100) {
    var cur = Math.max(1, Math.floor(p.maxHP() * set.hp / 100));
    p.originalCurHP = cur;
  }
  return p;
}

function makeField(field, attackerIsMine) {
  field = field || {};
  var mySide = field.my || {}, oppSide = field.opp || {};
  var a = attackerIsMine ? mySide : oppSide, d = attackerIsMine ? oppSide : mySide;
  var side = function (s) {
    return {isReflect: !!s.reflect, isLightScreen: !!s.light, isAuroraVeil: !!s.aurora, isTailwind: !!s.tailwind, isHelpingHand: !!s.hh, isFriendGuard: !!s.fg};
  };
  return new C.Field({
    gameType: field.doubles ? 'Doubles' : 'Singles',
    weather: field.weather || undefined,
    terrain: field.terrain || undefined,
    isGravity: !!field.gravity,
    attackerSide: side(a),
    defenderSide: side(d),
  });
}

function koInfo(r, hpLeft) {
  var kc = null;
  try { kc = r.kochance(); } catch (e) { kc = null; }
  var range = r.range();
  if (!range[1]) return {n: 0, chance: 0, text: '효과 없음'};
  if (!kc || !kc.n) {
    var avg = (range[0] + range[1]) / 2;
    var est = Math.ceil(hpLeft / Math.max(1, avg));
    return {n: est, chance: 0, text: est > 9 ? '9타 이상' : '약 ' + est + '타'};
  }
  if (kc.chance == null) return {n: kc.n, chance: 0.5, text: '약 ' + kc.n + '타'};
  var ch = kc.chance;
  if (ch >= 0.999) return {n: kc.n, chance: 1, text: '확정 ' + kc.n + '타'};
  if (ch < 0.01) return {n: kc.n, chance: ch, text: '난수 ' + kc.n + '타 1% 미만'};
  return {n: kc.n, chance: ch, text: '난수 ' + kc.n + '타 ' + (ch * 100).toFixed(ch < 0.1 ? 1 : 0) + '%'};
}

/* Damage of one move. Returns null for status moves. */
function damage(att, def, moveEn, field, attackerIsMine, opts) {
  opts = opts || {};
  var row = moveRow(moveEn);
  if (row && row[3] === 'X') return null;
  var ap = makePokemon(att, true), dp = makePokemon(def, false);
  var mv = new C.Move(GEN, moveEn, {isCrit: !!opts.crit});
  if (COMPAT) {
    var patched = compatPatch(ap, dp, mv);
    if (patched === 'immune') {
      return {move: moveEn, type: mv.type, cat: mv.category, prio: mv.priority || 0, min: 0, max: 0, hp: dp.maxHP(), cur: dp.curHP(), p1: 0, p2: 0,
        ko: {n: 0, chance: 0, text: '효과 없음 (' + dp.ability + ')'}, desc: 'compat: immune'};
    }
    if (patched) mv = patched;
  }
  if (mv.category === 'Status') return null;
  var r = C.calculate(GEN, ap, dp, mv, makeField(field, attackerIsMine));
  var range = r.range();
  var hp = dp.maxHP(), cur = dp.curHP();
  var ko = koInfo(r, cur);
  return {
    rolls: rollsOf(r.damage),
    atkStats: STAT.map(function (k) { return ap.rawStats[k]; }), defStats: STAT.map(function (k) { return dp.rawStats[k]; }),
    move: moveEn, type: mv.type, cat: mv.category, prio: mv.priority || 0,
    min: range[0], max: range[1], hp: hp, cur: cur,
    p1: Math.floor(range[0] / hp * 1000) / 10, p2: Math.floor(range[1] / hp * 1000) / 10,
    ko: ko,
    desc: (function () { try { return r.desc(); } catch (e) { return ''; } })(),
  };
}

/* M-D rule changes for the older engine (approximations where noted). */
function compatPatch(ap, dp, mv) {
  var ab = ap.ability, bp = mv.bp, mul = 1, type = mv.type;
  if (mv.named('Raging Bull')) type = /Aqua/.test(ap.name) ? 'Water' : /Blaze/.test(ap.name) ? 'Fire' : /Combat/.test(ap.name) ? 'Fighting' : type;
  if (ab === 'Liquid Voice' && mv.flags && mv.flags.sound) type = 'Water';
  if (dp.ability === 'Storm Drain' && type === 'Water' && ab !== 'Mold Breaker') return 'immune';
  if (ab === 'Special Order') ap.boosts.spa = Math.min(6, (ap.boosts.spa || 0) + 1);
  if (ab === 'Download') {
    var dDef = dp.rawStats.def, dSpd = dp.rawStats.spd;
    if (dSpd <= dDef) ap.boosts.spa = Math.min(6, (ap.boosts.spa || 0) + 1); else ap.boosts.atk = Math.min(6, (ap.boosts.atk || 0) + 1);
  }
  if (mv.named('Dragon Energy')) bp = Math.max(1, Math.floor(150 * ap.curHP() / ap.maxHP()));
  if (mv.named('Crush Grip')) {
    var x = 100 * Math.floor(dp.curHP() * 4096 / dp.maxHP());
    bp = Math.floor(Math.floor((120 * x + 2048 - 1) / 4096) / 100) || 1;
  }
  if (ab === 'Toxic Boost' && (ap.status === 'psn' || ap.status === 'tox') && mv.category === 'Physical') mul *= 2;
  if (ab === 'Transistor' && mv.type === 'Electric') mul *= 5325 / 4096;   // attack modifier applied as power (approx.)
  if (ab === "Dragon's Maw" && mv.type === 'Dragon') mul *= 1.5;          // attack modifier applied as power (approx.)
  if (bp === mv.bp && mul === 1) return null;
  return new C.Move(GEN, mv.name, {isCrit: mv.isCrit, overrides: {basePower: Math.max(1, Math.round(bp * mul))}});
}

/* The 16 damage rolls; multi-hit moves are summed hit by hit. */
function rollsOf(d) {
  if (typeof d === 'number') return [d];
  if (!Array.isArray(d)) return [];
  if (Array.isArray(d[0])) {
    var out = d[0].map(function () { return 0; });
    d.forEach(function (hit) { hit.forEach(function (v, i) { out[i] += v; }); });
    return out;
  }
  return d.slice();
}

/* 결정력 (Korean community convention):
   attack stat x power x STAB x item x ability x weather/terrain, no crits, no defender.
   Ported from the 2026-11 "정찰 도감" calculator. */
var ITEM_TYPE = {'Charcoal': 'Fire', 'Mystic Water': 'Water', 'Miracle Seed': 'Grass', 'Magnet': 'Electric', 'Never-Melt Ice': 'Ice', 'Black Belt': 'Fighting', 'Poison Barb': 'Poison', 'Soft Sand': 'Ground', 'Sharp Beak': 'Flying', 'Twisted Spoon': 'Psychic', 'Silver Powder': 'Bug', 'Hard Stone': 'Rock', 'Spell Tag': 'Ghost', 'Dragon Fang': 'Dragon', 'Black Glasses': 'Dark', 'Metal Coat': 'Steel', 'Silk Scarf': 'Normal', 'Fairy Feather': 'Fairy'};
var ATE = {'Aerilate': 'Flying', 'Pixilate': 'Fairy', 'Refrigerate': 'Ice', 'Galvanize': 'Electric', 'Dragonize': 'Dragon'};
var STAT_KO = {hp: 'HP', atk: '공격', def: '방어', spa: '특공', spd: '특방', spe: '스피드'};
function power(set, moveEn, field) {
  field = field || {};
  var ap = makePokemon(set, true);
  var mv = new C.Move(GEN, moveEn);
  if (mv.category === 'Status') return {err: '변화 기술이라 결정력이 없어요'};
  if (!mv.bp) return {err: '위력이 상황에 따라 바뀌거나 고정 대미지라 결정력을 따로 내지 않아요'};
  if (mv.named('Foul Play')) return {err: '상대의 공격 실수치로 계산하는 기술이에요'};
  var phys = mv.category === 'Physical';
  var key = mv.named('Body Press') ? 'def' : phys ? 'atk' : 'spa';
  var stat = Math.floor(ap.rawStats[key] * stageMul((set.boosts || {})[key]));
  var abil = ap.ability || '', item = ap.item || '', fl = mv.flags || {}, parts = [];
  var am = 1, im = 1, fm = 1, type = mv.type, bp = mv.bp;
  if (phys && (abil === 'Huge Power' || abil === 'Pure Power')) { stat *= 2; parts.push(abil + ' 공격 x2'); }
  if (phys && (abil === 'Hustle' || abil === 'Gorilla Tactics')) { stat = Math.floor(stat * 1.5); parts.push(abil + ' 공격 x1.5'); }
  if (!phys && abil === 'Solar Power' && field.weather === 'Sun') { stat = Math.floor(stat * 1.5); }
  if (ATE[abil] && type === 'Normal') { type = ATE[abil]; am *= 1.2; }
  if (abil === 'Liquid Voice' && fl.sound) type = 'Water';
  var stab = ap.types.indexOf(type) >= 0 ? (abil === 'Adaptability' ? 2 : 1.5) : 1;
  if (abil === 'Technician' && bp <= 60) am *= 1.5;
  if (abil === 'Tough Claws' && fl.contact) am *= 1.3;
  if (abil === 'Iron Fist' && fl.punch) am *= 1.2;
  if (abil === 'Strong Jaw' && fl.bite) am *= 1.5;
  if (abil === 'Mega Launcher' && fl.pulse) am *= 1.5;
  if (abil === 'Sharpness' && fl.slicing) am *= 1.5;
  if (abil === 'Punk Rock' && fl.sound) am *= 1.3;
  if (abil === 'Reckless' && (mv.recoil || mv.hasCrashDamage)) am *= 1.2;
  if (abil === 'Sheer Force' && mv.secondaries) am *= 1.3;
  if (abil === 'Steelworker' && type === 'Steel') am *= 1.5;
  if (abil === 'Transistor' && type === 'Electric') am *= 1.3;
  if (abil === "Dragon's Maw" && type === 'Dragon') am *= 1.5;
  if (abil === 'Rocky Payload' && type === 'Rock') am *= 1.5;
  if (abil === 'Water Bubble' && type === 'Water') am *= 2;
  if (abil === 'Sand Force' && field.weather === 'Sand' && /Rock|Ground|Steel/.test(type)) am *= 1.3;
  if (abil === 'Toxic Boost' && phys && (set.status === 'psn' || set.status === 'tox')) am *= 2;
  if (item === 'Life Orb') im *= 1.3;
  if (ITEM_TYPE[item] === type) im *= 1.2;
  if (item === 'Choice Band' && phys) im *= 1.5;
  if (item === 'Choice Specs' && !phys) im *= 1.5;
  if (item === 'Muscle Band' && phys) im *= 1.1;
  if (item === 'Wise Glasses' && !phys) im *= 1.1;
  if (item === 'Punching Glove' && fl.punch) im *= 1.1;
  if (field.weather === 'Sun') { if (type === 'Fire') fm *= 1.5; if (type === 'Water') fm *= 0.5; }
  if (field.weather === 'Rain') { if (type === 'Water') fm *= 1.5; if (type === 'Fire') fm *= 0.5; }
  var grounded = ap.types.indexOf('Flying') < 0 && abil !== 'Levitate' && item !== 'Air Balloon';
  if (grounded && ((field.terrain === 'Electric' && type === 'Electric') || (field.terrain === 'Grassy' && type === 'Grass') || (field.terrain === 'Psychic' && type === 'Psychic'))) fm *= 1.3;
  var hits = 1, data = GEN.moves.get(C.toID(moveEn)) || {};
  if (mv.named('Triple Axel')) { bp = 120; } else if (mv.named('Triple Kick')) { bp = 60; }
  else if (typeof data.multihit === 'number' && data.multihit > 1) hits = data.multihit;
  var per = Math.floor(stat * bp * stab * im * am * fm);
  var f = STAT_KO[key] + ' ' + stat + ' x 위력 ' + bp + ' x 자속 ' + stab;
  if (im !== 1) f += ' x 도구 ' + (+im.toFixed(2));
  if (am !== 1) f += ' x 특성 ' + (+am.toFixed(2));
  if (fm !== 1) f += ' x 날씨·필드 ' + (+fm.toFixed(2));
  if (hits > 1) f += ' x ' + hits + '회';
  return {val: per * hits, per: per, hits: hits, stat: stat, key: key, bp: bp, stab: stab, type: type, formula: f, parts: parts,
    multi: Array.isArray(data.multihit) ? data.multihit : null};
}
/* 내구 지수 = HP x 방어(특방) / 0.411 */
function bulk(set) {
  var p = makePokemon(set, false), s = p.rawStats;
  return {hp: s.hp, def: s.def, spd: s.spd, phys: Math.round(s.hp * s.def / 0.411), spec: Math.round(s.hp * s.spd / 0.411)};
}

function stageMul(n) { n = Math.max(-6, Math.min(6, n || 0)); return n >= 0 ? (2 + n) / 2 : 2 / (2 - n); }

/* Effective speed with the common modifiers. side = {tailwind}, field = {weather, terrain} */
function speed(set, side, field) {
  side = side || {}; field = field || {};
  var p = makePokemon(set, false);
  var s = p.rawStats.spe;
  s = Math.floor(s * stageMul(set.boosts && set.boosts.spe));
  var item = itemOf(set), ab = abilityOf(set);
  if (item === 'Choice Scarf') s = Math.floor(s * 1.5);
  if (item === 'Iron Ball') s = Math.floor(s * 0.5);
  var w = field.weather;
  if ((ab === 'Swift Swim' && w === 'Rain') || (ab === 'Chlorophyll' && w === 'Sun') ||
      (ab === 'Sand Rush' && w === 'Sand') || (ab === 'Slush Rush' && w === 'Snow') ||
      (ab === 'Surge Surfer' && field.terrain === 'Electric') || (ab === 'Unburden' && set.abilityOn)) s *= 2;
  if (side.tailwind) s *= 2;
  if (set.status === 'par' && ab !== 'Quick Feet') s = Math.floor(s * 0.5);
  if (set.status && ab === 'Quick Feet') s = Math.floor(s * 1.5);
  return s;
}

/* Raw Lv50 stats for display. */
function stats(set) {
  var p = makePokemon(set, false);
  return STAT.map(function (k) { return p.rawStats[k]; });
}
function speedTiers(id, f) {
  var m = BY[id];
  var base = f && m.mg && m.mg[f - 1] ? m.mg[f - 1].bs[5] : m.bs[5];
  var at = function (sp, mult) { return Math.floor((base + 20 + sp) * mult); };
  return {max: at(32, 1.1), neutral: at(32, 1), zero: at(0, 1), min: at(0, 0.9), base: base};
}

window.Eng = {compat: function () { return COMPAT; }, power: power, bulk: bulk, init: init, mon: mon, damage: damage, speed: speed, stats: stats, speedTiers: speedTiers,
  speciesName: speciesName, abilityOf: abilityOf, itemOf: itemOf, moveRow: moveRow, stageMul: stageMul};
})();
