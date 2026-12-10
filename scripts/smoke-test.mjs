// Stops the weekly update when the new engine or data looks broken,
// so the live page keeps the last good version.
// Usage: node scripts/smoke-test.mjs <calc.js> <engine.js> <data.json>
import fs from 'node:fs';
import vm from 'node:vm';
const [calcPath, engPath, dataPath] = process.argv.slice(2);
const ctx = {console}; ctx.window = ctx; ctx.self = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(calcPath, 'utf8'), ctx);
vm.runInContext(fs.readFileSync(engPath, 'utf8'), ctx);
const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const E = ctx.Eng; E.init(ctx.calc, data);
const fail = m => { console.error('SMOKE TEST FAILED: ' + m); process.exit(1); };
if (!/^M-[A-Z]$/.test(data.meta.reg)) fail('regulation ' + data.meta.reg);
if (data.mons.length < 200) fail('only ' + data.mons.length + ' Pokémon');
for (const id of ['garchomp', 'primarina', 'charizard']) if (!E.mon(id)) fail('missing ' + id);
// Known Champions result: Jolly 2/32/0/0/0/32 Garchomp Earthquake vs Modest 2/0/0/32/0/32 Primarina = 109-130
const g = {id: 'garchomp', f: 0, item: null, ability: 'Rough Skin', nature: 'Jolly', sp: [2, 32, 0, 0, 0, 32], moves: ['Earthquake']};
const p = {id: 'primarina', f: 0, item: null, ability: 'Torrent', nature: 'Modest', sp: [2, 0, 0, 32, 0, 32], moves: []};
const r = E.damage(g, p, 'Earthquake', {}, true);
if (!r || r.min !== 109 || r.max !== 130) fail('Garchomp EQ vs Primarina gave ' + (r && r.min) + '-' + (r && r.max));
if (E.speed(g, {}, {}) !== 169) fail('Garchomp speed ' + E.speed(g, {}, {}));
// every preset of every Pokémon must calculate without throwing
let n = 0;
for (const m of data.mons) {
  for (const fmt of ['s', 'd']) {
    const u = m[fmt]; if (!u) continue;
    for (const ps of u.ps) {
      const set = {id: m.id, f: ps.f, item: ps.i != null ? data.dict.items[ps.i][0] : null, ability: data.dict.abilities[ps.a][0],
        nature: data.dict.natures[ps.n][0], sp: ps.s, moves: ps.m.map(i => data.dict.moves[i][0])};
      for (const mv of set.moves) { try { E.damage(set, p, mv, {}, false); n++; } catch (e) { fail(`${m.en} ${mv}: ${e.message}`); } }
    }
  }
}
console.log(`smoke test ok · ${data.meta.reg} · ${data.mons.length} Pokémon · ${n} preset calcs`);
