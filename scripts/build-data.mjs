// Builds app/data.json for the Champions battle assist.
// Every input is a local path; the GitHub workflow downloads them first.
//
//   node scripts/build-data.mjs \
//     --calc app/vendor/calc.js            damage engine bundle (built from smogon/damage-calc)
//     --ps   <pokemon-showdown checkout>    legality, learnsets, random-battle sets (read as text, never run)
//     --smogon <pkmn/smogon checkout>       monthly ladder stats (data/stats/*.json)
//     --pokeapi <dir of PokeAPI csv files>  Korean names
//     --seed seed                           names-ko.json, official-snapshot.json, names-ko.override.json
//     --out app
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import {readTsLiterals} from './ts-literal.mjs';

const A = {};
for (let i = 2; i < process.argv.length; i += 2) A[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
for (const k of ['calc', 'ps', 'smogon', 'pokeapi', 'seed', 'out']) if (!A[k]) throw new Error('missing --' + k);

const toID = s => ('' + s).toLowerCase().replace(/[^a-z0-9]+/g, '');
const readJSON = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const exists = p => { try { fs.accessSync(p); return true; } catch { return false; } };
const r1 = x => Math.round(x * 10) / 10;
const warn = [];

// ---------- damage engine (our own bundle of smogon/damage-calc) ----------
const ctx = {console};
ctx.window = ctx; ctx.self = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(A.calc, 'utf8'), ctx);
const C = ctx.calc;
const G0 = C.Generations.get(0);
const CALC_ALIAS = {aegislash: 'aegislashshield'};
const calcSpecies = id => G0.species.get(id) || G0.species.get(CALC_ALIAS[id] || '');
const calcMove = id => G0.moves.get(id);

// ---------- Pokémon Showdown data (parsed, not executed) ----------
const PS = A.ps;
const Pokedex = readTsLiterals(path.join(PS, 'data/pokedex.ts')).Pokedex;
const FormatsData = readTsLiterals(path.join(PS, 'data/mods/champions/formats-data.ts')).FormatsData;
const Learnsets = readTsLiterals(path.join(PS, 'data/mods/champions/learnsets.ts')).Learnsets;
const BaseItems = readTsLiterals(path.join(PS, 'data/items.ts')).Items;
const ChampItems = readTsLiterals(path.join(PS, 'data/mods/champions/items.ts')).Items;
const Formats = readTsLiterals(path.join(PS, 'config/formats.ts')).Formats;
const rbDir = path.join(PS, 'data/random-battles/champions');
const RB = {
  s: exists(path.join(rbDir, 'sets.json')) ? readJSON(path.join(rbDir, 'sets.json')) : {},
  d: exists(path.join(rbDir, 'doubles-sets.json')) ? readJSON(path.join(rbDir, 'doubles-sets.json')) : {},
};
let psCommit = '';
try { psCommit = fs.readFileSync(path.join(PS, '.git/HEAD'), 'utf8').trim(); } catch {}

// Current ladder formats: the newest "Reg M-x" names on the Champions ladder.
const champFormats = Formats.filter(f => f && typeof f.name === 'string' && /^\[Gen 9 Champions\] (BSS|VGC 2026) Reg M-[A-Z]$/.test(f.name));
const regOf = f => f.name.match(/Reg (M-[A-Z])$/)[1];
const newest = kind => champFormats.filter(f => f.name.includes(kind)).sort((a, b) => regOf(b).localeCompare(regOf(a)))[0];
const fmtS = newest('BSS');
const fmtD = newest('VGC');
if (!fmtS) throw new Error('no Champions BSS format found in config/formats.ts');
const REG = regOf(fmtS);
const banS = new Set((fmtS.banlist || []).map(toID));
const flatBanTags = ['Mythical', 'Restricted Legendary'];

// ---------- names ----------
const seedNames = readJSON(path.join(A.seed, 'names-ko.json'));
const overNames = exists(path.join(A.seed, 'names-ko.override.json')) ? readJSON(path.join(A.seed, 'names-ko.override.json')) : {};
function csv(file) {
  const txt = fs.readFileSync(path.join(A.pokeapi, file), 'utf8').replace(/\r/g, '');
  const [head, ...rows] = txt.split('\n').filter(Boolean);
  const cols = head.split(',');
  return rows.map(line => {
    const cells = []; let cur = ''; let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true; else if (ch === ',') { cells.push(cur); cur = ''; } else cur += ch;
    }
    cells.push(cur);
    const o = {}; cols.forEach((c, i) => { o[c] = cells[i]; }); return o;
  });
}
function pokeapiNames(table, idcol, namesFile) {
  const ids = {}; for (const r of csv(table)) ids[r.id] = r.identifier;
  const out = {};
  for (const r of csv(namesFile)) if (r.local_language_id === '3' && ids[r[idcol]]) out[toID(ids[r[idcol]])] = r.name;
  return out;
}
const KO = {
  species: Object.fromEntries(csv('pokemon_species_names.csv').filter(r => r.local_language_id === '3').map(r => [r.pokemon_species_id, r.name])),
  move: pokeapiNames('moves.csv', 'move_id', 'move_names.csv'),
  item: pokeapiNames('items.csv', 'item_id', 'item_names.csv'),
  ability: pokeapiNames('abilities.csv', 'ability_id', 'ability_names.csv'),
  nature: pokeapiNames('natures.csv', 'nature_id', 'nature_names.csv'),
};
const nameOf = (kind, en) => {
  const ov = overNames[kind] && overNames[kind][en];
  if (ov) return ov;
  const s = seedNames[kind] && seedNames[kind][en];
  if (s) return s;
  const map = {moves: KO.move, items: KO.item, abilities: KO.ability, natures: KO.nature}[kind];
  const k = map && map[toID(en)];
  if (k) return k;
  warn.push(`이름 없음 ${kind}: ${en}`);
  return en;
};
const REGION = {Alola: '알로라', Galar: '가라르', Hisui: '히스이', Paldea: '팔데아'};
const FORM_KO = {
  'Tatsugiri': '싸리용(젖힌 모습)', 'Tatsugiri-Droopy': '싸리용(늘어진 모습)', 'Tatsugiri-Stretchy': '싸리용(뻗은 모습)',
  'Greninja-Bond': '개굴닌자(유대변화)',
  'Squawkabilly-Blue': '시비꼬(블루 페더)', 'Squawkabilly-White': '시비꼬(화이트 페더)',
};
function speciesKo(en) {
  if (overNames.species && overNames.species[en]) return overNames.species[en];
  if (seedNames.species[en]) return seedNames.species[en];
  if (FORM_KO[en]) return FORM_KO[en];
  const d = Pokedex[toID(en)] || Pokedex[toID(en.replace(/-Shield$/, ''))];
  if (!d) { warn.push('도감 없음 ' + en); return en; }
  const baseKo = KO.species[String(d.num)] || en;
  if (!d.forme) return baseKo;
  const forme = d.forme;
  if (/Mega/.test(forme)) {
    const parent = typeof d.battleOnly === 'string' ? d.battleOnly : d.baseSpecies;
    let pk = parent !== d.baseSpecies ? speciesKo(parent) : baseKo;
    pk = pk.replace(/\(.*\)$/, '');
    const suffix = (forme.match(/Mega-([XYZ])$/) || [])[1] || '';
    const sub = FORM_KO[parent] ? FORM_KO[parent].replace(/^[^(]*/, '') : '';
    return '메가' + pk + suffix + sub;
  }
  const reg = Object.keys(REGION).find(r => forme.startsWith(r));
  if (reg) return REGION[reg] + baseKo;
  warn.push('폼 이름 추정 ' + en);
  return baseKo + '(' + forme + ')';
}

// ---------- legality ----------
const legalIds = Object.entries(FormatsData)
  .filter(([id, v]) => v.tier !== 'Illegal' && !v.isNonstandard && !banS.has(id))
  .map(([id]) => id)
  .filter(id => {
    const d = Pokedex[id];
    if (!d) { warn.push('formats-data에만 있음 ' + id); return false; }
    if ((d.tags || []).some(t => flatBanTags.includes(t))) return false;
    if (!calcSpecies(id)) { warn.push('계산 엔진에 없음 ' + d.name); return false; }
    return true;
  });
const isMega = d => !!d.requiredItem && /Mega/.test(d.forme || '');
const parentOf = d => (typeof d.battleOnly === 'string' ? d.battleOnly : d.baseSpecies);

const legalItems = Object.keys(BaseItems).filter(id => {
  const c = ChampItems[id];
  const ns = c && 'isNonstandard' in c ? c.isNonstandard : BaseItems[id].isNonstandard;
  return !ns && !banS.has(id);
});
const legalItemNames = new Set(legalItems.map(id => BaseItems[id].name));

// selectable species = what can appear in team preview
const selectable = legalIds.filter(id => {
  const d = Pokedex[id];
  if (isMega(d)) return false;
  if (d.battleOnly) return false;
  return true;
});
const megasByParent = {};
for (const id of legalIds) {
  const d = Pokedex[id];
  if (!isMega(d)) continue;
  if (!legalItemNames.has(d.requiredItem)) { warn.push('메가스톤 비합법 ' + d.name); continue; }
  const p = toID(parentOf(d));
  (megasByParent[p] = megasByParent[p] || []).push(id);
}
const ATK_FORM = {aegislash: 'Aegislash-Blade', palafin: 'Palafin-Hero'};

// ---------- dictionaries (index tables keep the file small) ----------
const dict = {moves: [], items: [], abilities: [], natures: []};
const idx = {moves: {}, items: {}, abilities: {}, natures: {}};
function ix(kind, en) {
  if (en == null || en === '') return null;
  if (idx[kind][en] != null) return idx[kind][en];
  let row;
  if (kind === 'moves') {
    const m = calcMove(toID(en));
    if (!m) { warn.push('계산 엔진 기술 없음 ' + en); return null; }
    const cat = m.category === 'Physical' ? 'P' : m.category === 'Special' ? 'S' : 'X';
    const flags = Object.keys(m.flags || {}).filter(f => ['contact', 'sound', 'punch', 'bite', 'slicing', 'pulse', 'bullet', 'wind'].includes(f));
    row = [m.name, nameOf('moves', m.name), m.type, cat, m.basePower || 0, m.priority || 0, m.multihit || 0, flags.join(' ')];
  } else if (kind === 'natures') {
    const n = G0.natures.get(toID(en));
    if (!n) return null;
    row = [n.name, nameOf('natures', n.name), n.plus === n.minus ? '' : n.plus, n.plus === n.minus ? '' : n.minus];
  } else {
    row = [en, nameOf(kind, en)];
  }
  idx[kind][en] = dict[kind].length;
  dict[kind].push(row);
  return idx[kind][en];
}
const NATURE_NAMES = ['Hardy', 'Lonely', 'Brave', 'Adamant', 'Naughty', 'Bold', 'Docile', 'Relaxed', 'Impish', 'Lax', 'Timid', 'Hasty', 'Serious', 'Jolly', 'Naive', 'Modest', 'Mild', 'Quiet', 'Bashful', 'Rash', 'Calm', 'Gentle', 'Sassy', 'Careful', 'Quirky'];
NATURE_NAMES.forEach(n => ix('natures', n));
for (const id of legalItems.sort()) ix('items', BaseItems[id].name);

// ---------- usage sources ----------
const official = readJSON(path.join(A.seed, 'official-snapshot.json'));
const smogonStats = {};
const smogonMeta = {};
for (const [fmt, file] of [['s', 'gen9championsbattlestadiumsingles.json'], ['d', 'gen9championsvgc2026.json']]) {
  const p = path.join(A.smogon, 'data/stats', file);
  if (!exists(p)) { warn.push('Smogon 통계 없음 ' + file); continue; }
  const s = readJSON(p);
  smogonStats[fmt] = s.pokemon || {};
  smogonMeta[fmt] = {battles: s.battles};
}
let latest = {};
try { latest = readJSON(path.join(A.smogon, 'smogon/latest.json')); } catch {}
const latestOf = pattern => {
  const hits = Object.entries(latest).filter(([k]) => pattern.test(k)).map(([k, v]) => [k, Array.isArray(v[0]) ? v[0] : v]);
  hits.sort((a, b) => (b[1][0] || '').localeCompare(a[1][0] || '') || b[0].localeCompare(a[0]));
  return hits[0];
};
const smLatestS = latestOf(/^gen9championsbssreg/);
const smLatestD = latestOf(/^gen9championsvgc2026reg[a-z]+$/);
const regFromId = id => { const m = /reg(m)([a-z])$/.exec(id || ''); return m ? 'M-' + m[2].toUpperCase() : ''; };
if (smLatestS) smogonMeta.s = {...smogonMeta.s, format: smLatestS[0], month: smLatestS[1][0], reg: regFromId(smLatestS[0])};
if (smLatestD) smogonMeta.d = {...smogonMeta.d, format: smLatestD[0], month: smLatestD[1][0], reg: regFromId(smLatestD[0])};

// Smogon entries are per battle form ("Garchomp-Mega-Z"); group them under the team-preview species.
function smogonFor(fmt, baseId) {
  const P = smogonStats[fmt] || {};
  const out = {base: null, megas: {}};
  for (const [name, v] of Object.entries(P)) {
    const id = toID(name);
    if (id === baseId) out.base = v;
    else if ((megasByParent[baseId] || []).includes(id)) out.megas[Pokedex[id].name] = v;
  }
  return out;
}
const pct = o => Object.entries(o || {}).filter(([k]) => k !== 'Nothing' && k !== '').map(([k, v]) => [k, r1(v * 100)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
const spreadParse = k => {
  const [nat, sp] = k.split(':');
  const nums = (sp || '').split('/').map(Number);
  return nums.length === 6 && nums.every(Number.isFinite) ? [nat, nums] : null;
};

// ---------- set building ----------
const STAT = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
function styleOf(speciesName, moveNames) {
  const sp = calcSpecies(toID(speciesName));
  let phys = 0, spec = 0;
  for (const mn of moveNames) {
    const m = calcMove(toID(mn));
    if (!m || !m.basePower) continue;
    if (m.category === 'Physical') phys++; else if (m.category === 'Special') spec++;
  }
  if (phys !== spec) return phys > spec ? 'atk' : 'spa';
  return sp.baseStats.atk >= sp.baseStats.spa ? 'atk' : 'spa';
}
function pickNature(natures, main, fallbackSpeed) {
  for (const [n] of natures) {
    const N = G0.natures.get(toID(n));
    if (!N) continue;
    if (N.minus === main && N.plus !== N.minus) continue;
    if (N.plus === main || N.plus === 'spe' || N.plus === 'def' || N.plus === 'spd' || N.plus === 'hp' || N.plus === N.minus) return N.name;
  }
  return main === 'atk' ? (fallbackSpeed ? 'Jolly' : 'Adamant') : (fallbackSpeed ? 'Timid' : 'Modest');
}
function pickSpread(spreads, main) {
  const mi = STAT.indexOf(main);
  for (const [sp] of spreads) if (sp[mi] >= 20) return sp;
  return null;
}
function topMoves(moves, style, n = 4) {
  // damaging moves of the main category first, then the most used of the rest
  const scored = moves.map(([mn, p]) => {
    const m = calcMove(toID(mn));
    const dmg = m && m.basePower > 0;
    const fits = dmg && ((style === 'atk' && m.category === 'Physical') || (style === 'spa' && m.category === 'Special'));
    return {mn, p, dmg, fits};
  }).filter(x => calcMove(toID(x.mn)));
  const picked = [];
  for (const x of scored) if (x.fits && picked.length < n) picked.push(x.mn);
  for (const x of scored) if (!picked.includes(x.mn) && picked.length < n) picked.push(x.mn);
  return picked;
}
function heuristicSpread(style, role, baseSpe) {
  const sp = [0, 0, 0, 0, 0, 0];
  const mi = STAT.indexOf(style);
  const bulky = /Bulky|Support|Wall|Tank/i.test(role || '');
  if (bulky) { sp[0] = 32; sp[mi] = 32; sp[5] = 2; }
  else { sp[mi] = 32; sp[5] = 32; sp[0] = 2; }
  const fast = !bulky && baseSpe >= 75;
  const nature = style === 'atk' ? (fast ? 'Jolly' : 'Adamant') : (fast ? 'Timid' : 'Modest');
  return {sp, nature};
}

/** Builds up to 3 coherent presets plus the raw usage lists for one species in one format. */
function buildUsage(baseName, fmt) {
  const baseId = toID(baseName);
  const sp = calcSpecies(baseId);
  const megas = (megasByParent[baseId] || []).map(id => Pokedex[id]);
  const off = (fmt === 's' ? official.singles : official.doubles)[baseName];
  const sm = smogonFor(fmt, baseId);
  const presets = [];
  let src = null, lists = null;

  // Newest regulation wins; on a tie the in-game official stats win over the Showdown ladder.
  const hasSm = !!(sm.base || Object.keys(sm.megas).length);
  const smReg = (smogonMeta[fmt] && smogonMeta[fmt].reg) || '';
  if (off && (!hasSm || official.reg >= smReg)) src = 'o';
  else if (hasSm) src = 's';
  else if ((fmt === 's' ? RB.s : RB.d)[baseId] || RB.s[baseId]) src = 'r';

  if (src === 'o') {
    lists = {mv: off.moves, it: off.items, ab: off.abilities, na: off.natures, sp: off.spreads, rank: off.rank};
    // Official numbers are per species (mega and non-mega users mixed together).
    // A preset per battle form keeps each one coherent; Showdown's per-form entry
    // supplies the style/spread/moves of a mega form when it exists.
    const items = off.items.length ? off.items : [['', 100]];
    const variants = [];
    for (const [item, p] of items.slice(0, 8)) {
      if (item && !legalItemNames.has(item)) continue;
      const mega = megas.find(m => m.requiredItem === item);
      const key = mega ? mega.name : 'base:' + item;
      if (variants.find(v => v.key === key)) continue;
      if (!mega && variants.filter(v => !v.mega).length >= 2) continue;
      variants.push({key, item, p, mega});
    }
    for (const v of variants.slice(0, 3)) {
      const formName = v.mega ? v.mega.name : baseName;
      const fs = calcSpecies(toID(formName));
      const smForm = v.mega ? sm.megas[v.mega.name] : sm.base;
      const smSpreads = smForm ? Object.entries(smForm.spreads || {}).map(([k, val]) => [spreadParse(k), val]).filter(x => x[0]).sort((a, b) => b[1] - a[1]) : [];
      const smMoves = smForm ? pct(smForm.moves) : [];
      let style;
      if (smMoves.length) style = styleOf(formName, smMoves.slice(0, 6).map(x => x[0]));
      else if (Math.abs(fs.baseStats.atk - fs.baseStats.spa) >= 8) style = fs.baseStats.atk > fs.baseStats.spa ? 'atk' : 'spa';
      else style = styleOf(formName, off.moves.slice(0, 8).map(x => x[0]));
      let spread = pickSpread(off.spreads, style), nature = pickNature(off.natures, style, true), est = !spread;
      if (v.mega && smSpreads.length) {
        const [nat, nums] = smSpreads[0][0];
        const mi = STAT.indexOf(style);
        if (nums[mi] >= 20) { spread = nums; nature = nat; est = false; }
      }
      const h = heuristicSpread(style, '', fs.baseStats.spe);
      const moveSource = v.mega && smMoves.length ? smMoves : off.moves;
      presets.push({
        form: formName, item: v.item || null, p: v.p,
        ability: v.mega ? Object.values(v.mega.abilities)[0] : (off.abilities[0] || [Object.values(sp.abilities)[0]])[0],
        nature: spread ? nature : h.nature,
        sp: spread || h.sp,
        moves: topMoves(moveSource.filter(([mn]) => !!calcMove(toID(mn))), style),
        est,
      });
    }
  } else if (src === 's') {
    const entries = [];
    if (sm.base) entries.push([baseName, sm.base, null]);
    for (const [mn, v] of Object.entries(sm.megas)) entries.push([mn, v, megas.find(m => m.name === mn)]);
    const total = entries.reduce((a, [, v]) => a + (v.count || 0), 0) || 1;
    entries.sort((a, b) => (b[1].count || 0) - (a[1].count || 0));
    const merged = {mv: {}, it: {}, ab: {}, na: {}, sp: {}};
    for (const [formName, v, mega] of entries) {
      const w = (v.count || 0) / total;
      const moves = pct(v.moves), items = pct(v.items), abil = pct(v.abilities);
      const spreads = Object.entries(v.spreads || {}).map(([k, val]) => [spreadParse(k), r1(val * 100)]).filter(x => x[0]).sort((a, b) => b[1] - a[1]);
      for (const [k, val] of moves) merged.mv[k] = (merged.mv[k] || 0) + val * w;
      for (const [k, val] of items) merged.it[k] = (merged.it[k] || 0) + val * w;
      for (const [k, val] of abil) merged.ab[k] = (merged.ab[k] || 0) + val * w;
      for (const [[nat, nums], val] of spreads) {
        merged.na[nat] = (merged.na[nat] || 0) + val * w;
        const key = nums.join('/');
        merged.sp[key] = (merged.sp[key] || 0) + val * w;
      }
      if (presets.length >= 3) continue;
      const style = styleOf(formName, moves.slice(0, 8).map(x => x[0]));
      const top = spreads[0];
      const h = heuristicSpread(style, '', calcSpecies(toID(formName)).baseStats.spe);
      const item = mega ? mega.requiredItem : (items.find(([it]) => legalItemNames.has(it) && !megas.some(m => m.requiredItem === it)) || [null])[0];
      presets.push({
        form: formName, item, p: r1(w * 100),
        ability: mega ? Object.values(mega.abilities)[0] : (abil[0] || [Object.values(sp.abilities)[0]])[0],
        nature: top ? top[0][0] : h.nature,
        sp: top ? top[0][1] : h.sp,
        moves: topMoves(moves, style),
        est: !top,
      });
    }
    const srt = o => Object.entries(o).map(([k, v]) => [k, r1(v)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
    lists = {mv: srt(merged.mv), it: srt(merged.it), ab: srt(merged.ab), na: srt(merged.na),
      sp: srt(merged.sp).map(([k, v]) => [k.split('/').map(Number), v])};
  } else if (src === 'r') {
    const rb = (fmt === 's' ? RB.s : RB.d)[baseId] || RB.s[baseId];
    const counts = {};
    for (const set of rb.sets || []) for (const m of set.movepool || []) counts[m] = (counts[m] || 0) + 1;
    const n = (rb.sets || []).length || 1;
    lists = {mv: Object.entries(counts).map(([k, v]) => [k, r1(v / n * 100)]).sort((a, b) => b[1] - a[1]), it: [], ab: [], na: [], sp: []};
    for (const set of (rb.sets || []).slice(0, 2)) {
      const style = styleOf(baseName, set.movepool || []);
      const h = heuristicSpread(style, set.role, sp.baseStats.spe);
      presets.push({
        form: baseName, item: null, p: r1(100 / n), role: set.role,
        ability: (set.abilities || [Object.values(sp.abilities)[0]])[0],
        nature: h.nature, sp: h.sp,
        moves: topMoves((set.movepool || []).map(m => [m, 1]), style),
        est: true,
      });
    }
    for (const m of megas) {
      const style = styleOf(m.name, lists.mv.map(x => x[0]));
      const h = heuristicSpread(style, '', m.baseStats.spe);
      presets.push({form: m.name, item: m.requiredItem, p: 0, ability: Object.values(m.abilities)[0], nature: h.nature, sp: h.sp, moves: topMoves(lists.mv, style), est: true});
    }
  }
  if (!src) return null;
  const enc = p => ({
    f: p.form === baseName ? 0 : 1 + megas.findIndex(m => m.name === p.form),
    i: p.item ? ix('items', p.item) : null,
    a: ix('abilities', p.ability),
    n: ix('natures', p.nature),
    s: p.sp,
    m: p.moves.map(m => ix('moves', m)).filter(x => x != null),
    p: p.p, e: p.est ? 1 : 0, r: p.role || undefined,
  });
  return {
    src,
    rank: lists.rank,
    ps: presets.map(enc),
    mv: lists.mv.slice(0, 12).map(([k, v]) => [ix('moves', k), v]).filter(x => x[0] != null),
    it: lists.it.slice(0, 8).filter(([k]) => legalItemNames.has(k)).map(([k, v]) => [ix('items', k), v]),
    ab: lists.ab.slice(0, 3).map(([k, v]) => [ix('abilities', k), v]),
    na: lists.na.slice(0, 5).map(([k, v]) => [ix('natures', k), v]).filter(x => x[0] != null),
    sp: lists.sp.slice(0, 5),
  };
}

// ---------- species records ----------
const mons = [];
for (const id of selectable) {
  const d = Pokedex[id];
  const s = calcSpecies(id);
  const ls = [id, toID(d.changesFrom || ''), toID(d.baseSpecies || '')].map(k => Learnsets[k]).find(x => x && x.learnset);
  if (!ls || !ls.learnset) warn.push('배울 수 있는 기술 없음 ' + d.name);
  const learn = Object.keys((ls && ls.learnset) || {}).map(mid => calcMove(mid)).filter(Boolean).map(m => ix('moves', m.name));
  const megas = (megasByParent[id] || []).map(mid => {
    const md = Pokedex[mid], ms = calcSpecies(mid);
    return {en: ms.name, ko: speciesKo(ms.name), t: ms.types, bs: STAT.map(k => ms.baseStats[k]), ab: Object.values(ms.abilities).map(a => ix('abilities', a)), st: ix('items', md.requiredItem)};
  });
  const rec = {
    id, en: d.name, ko: speciesKo(s.name), num: d.num,
    t: s.types, bs: STAT.map(k => s.baseStats[k]),
    ab: [...new Set(Object.values(d.abilities))].filter(a => a !== 'No Ability').map(a => ix('abilities', a)),
    w: s.weightkg,
    mg: megas.length ? megas : undefined,
    af: ATK_FORM[id],
    ls: [...new Set(learn)].filter(x => x != null).sort((a, b) => a - b),
  };
  for (const fmt of ['s', 'd']) {
    let u = buildUsage(s.name, fmt);
    if (!u && d.baseSpecies && d.baseSpecies !== s.name && calcSpecies(toID(d.baseSpecies))) {
      u = buildUsage(calcSpecies(toID(d.baseSpecies)).name, fmt);
      if (u) { u.ps = u.ps.filter(p => p.f === 0); u.borrowed = d.baseSpecies; }
    }
    if (u) rec[fmt] = u;
  }
  if (!rec.s && !rec.d) warn.push('사용 데이터 없음 ' + s.name);
  mons.push(rec);
}
mons.sort((a, b) => ((a.s && a.s.rank) || 999) - ((b.s && b.s.rank) || 999) || a.ko.localeCompare(b.ko, 'ko'));

// ---------- output ----------
const newIds = mons.filter(m => m.s && m.s.src === 'r').map(m => m.en);
const meta = {
  kind: 'champions-assist-data',
  schema: 1,
  built: new Date().toISOString().slice(0, 10),
  reg: REG,
  formats: {s: fmtS.name, d: fmtD ? fmtD.name : null},
  engine: A.engineLabel || 'smogon/damage-calc',
  sources: [
    {k: 'o', label: official.label, date: official.date, note: `${official.reg} 기준 스냅숏`},
    smogonMeta.s ? {k: 's', label: 'Showdown 래더 통계 · 싱글(BSS)', date: smogonMeta.s.month || '', note: `${smogonMeta.s.format || ''} ${smogonMeta.s.battles || ''}전`} : null,
    smogonMeta.d ? {k: 's', label: 'Showdown 래더 통계 · 더블(VGC)', date: smogonMeta.d.month || '', note: `${smogonMeta.d.format || ''} ${smogonMeta.d.battles || ''}전`} : null,
    {k: 'r', label: 'Showdown Champions 랜덤배틀 세트(통계가 없는 포켓몬용 추정)', date: '', note: psCommit.slice(0, 40)},
  ].filter(Boolean),
  newThisReg: newIds,
  warnings: warn.slice(0, 200),
};
const types = seedNames.types;
const data = {meta, types, dict, mons};
// the version only changes when the content changes (not the build date)
const json = JSON.stringify(Object.assign({}, data, {meta: Object.assign({}, meta, {built: ''})}));
const version = crypto.createHash('sha1').update(json).digest('hex').slice(0, 10);
data.meta.version = version;
fs.mkdirSync(A.out, {recursive: true});
// one Pokémon per line keeps weekly git diffs small and readable
const lines = ['{"meta":' + JSON.stringify(data.meta) + ',', '"types":' + JSON.stringify(types) + ',', '"dict":' + JSON.stringify(dict) + ',', '"mons":['];
mons.forEach((m, i) => lines.push(JSON.stringify(m) + (i < mons.length - 1 ? ',' : '')));
lines.push(']}');
fs.writeFileSync(path.join(A.out, 'data.json'), lines.join('\n') + '\n');
fs.writeFileSync(path.join(A.out, 'version.json'), JSON.stringify({version, built: meta.built, reg: REG}) + '\n');
console.log(`reg ${REG} · mons ${mons.length} · megas ${mons.reduce((a, m) => a + (m.mg ? m.mg.length : 0), 0)} · moves ${dict.moves.length} · items ${dict.items.length} · abilities ${dict.abilities.length}`);
console.log('new this reg', newIds.length, newIds.join(', '));
console.log('src s', mons.filter(m => m.s).reduce((a, m) => { a[m.s.src] = (a[m.s.src] || 0) + 1; return a; }, {}), 'no singles data', mons.filter(m => !m.s).map(m => m.en).join(', '));
console.log('warnings', warn.length); console.log(warn.slice(0, 60).join('\n'));
console.log('size', fs.statSync(path.join(A.out, 'data.json')).size, 'version', version);
