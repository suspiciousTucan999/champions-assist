/* Champions battle assist: app logic (state, screens, recommendations). */
{
'use strict';
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const toID = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const STAT = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const SL = ['H', 'A', 'B', 'C', 'D', 'S'];
const SK = {hp: 'H', atk: 'A', def: 'B', spa: 'C', spd: 'D', spe: 'S'};
const CHO = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const FIRST_TURN_ONLY = new Set(['Fake Out', 'First Impression']);
const KEY = 'champ-assist.v1', RKEY = 'champ-assist.recog.v1';
/* inside the Android app (WebActivity) this bridge exists; the overlay over the game uses overlay.js */
const APP = window.AndroidApp || null;
const TABS = ['prev', 'battle', 'team', 'info'];

let DATA = null, D = null, BY = {}, KO_MON = {}, IDX = {};
const S = {
  fmt: 's', tab: 'prev',
  teams: [{name: '내 팀 1', mons: [null, null, null, null, null, null]}], team: 0,
  opp: [null, null, null, null, null, null],
  picks: [], b: {my: 0, opp: 0, myHP: 100, oppHP: 100, myB: {}, oppB: {}, myStat: '', oppStat: '', myMega: true},
  field: {weather: 'auto', terrain: 'auto', tr: false, crit: false, my: {}, opp: {}},
  scan: null,
};
let R = {calib: null, refs: {}, typeLab: {}, n: 0};

/* ---------- storage ---------- */
function load() {
  try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s) Object.assign(S, s, {tab: 'prev', scan: null}); } catch (e) {}
  try { const r = JSON.parse(localStorage.getItem(RKEY) || 'null'); if (r) R = Object.assign(R, r); } catch (e) {}
}
let saveT = 0;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    try {
      const c = {};
      Object.keys(S).forEach(k => { if (k[0] !== '_' && k !== 'scan' && k !== 'tab') c[k] = S[k]; });
      localStorage.setItem(KEY, JSON.stringify(c));
    } catch (e) {}
  }, 150);
}
function saveR() { try { localStorage.setItem(RKEY, JSON.stringify(R)); } catch (e) { toast('저장 공간이 부족해서 학습 내용을 저장하지 못했어요'); } }
let toastT = 0;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600); }

/* ---------- names and search ---------- */
function chosung(s) { let o = ''; for (const ch of s) { const c = ch.charCodeAt(0); o += (c >= 0xAC00 && c <= 0xD7A3) ? CHO[Math.floor((c - 0xAC00) / 588)] : ch; } return o; }
const isCho = q => /^[ㄱ-ㅎ]+$/.test(q);
const norm = s => String(s || '').replace(/\s+/g, '').toLowerCase();
function searchList(list, q) {
  // list: [{key, ko, en, rank}]
  q = norm(q);
  if (!q) return list.slice(0, 60);
  const cho = isCho(q), out = [];
  for (const it of list) {
    const ko = norm(it.ko), en = toID(it.en), c = cho ? chosung(ko) : '';
    let sc = -1;
    if (cho) { if (c.startsWith(q)) sc = 3; else if (c.includes(q)) sc = 1; }
    else {
      const qe = toID(q);
      if (ko === q || (qe && en === qe)) sc = 5;
      else if (ko.startsWith(q) || (qe && en.startsWith(qe))) sc = 4;
      else if (ko.includes(q) || (qe && qe.length > 1 && en.includes(qe))) sc = 2;
    }
    if (sc >= 0) out.push([sc, it]);
  }
  out.sort((a, b) => b[0] - a[0] || (a[1].rank || 999) - (b[1].rank || 999));
  return out.slice(0, 60).map(x => x[1]);
}
const typeKo = t => (DATA.types && DATA.types[t]) || t;
function typeChip(t) {
  const hex = Recog.TYPE_HEX[t] || '#888';
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  const lt = (0.299 * r + 0.587 * g + 0.114 * b) > 165;
  return `<span class="tc${lt ? ' lt' : ''}" style="background:${hex}">${esc(typeKo(t))}</span>`;
}
const mvKo = en => { const i = IDX.moves[en]; return i == null ? en : D.moves[i][1]; };
const itKo = en => { const i = IDX.items[en]; return i == null ? (en || '') : D.items[i][1]; };
const abKo = en => { const i = IDX.abilities[en]; return i == null ? (en || '') : D.abilities[i][1]; };
const naKo = en => { const i = IDX.natures[en]; return i == null ? (en || '') : D.natures[i][1]; };
function natureLabel(en) {
  const i = IDX.natures[en]; if (i == null) return en || '';
  const r = D.natures[i];
  return r[2] ? `${r[1]} (${SK[r[2]]}↑ ${SK[r[3]]}↓)` : `${r[1]} (무보정)`;
}
const spText = sp => (sp || []).map((v, i) => v ? SL[i] + v : '').filter(Boolean).join(' ') || '투자 없음';

/* ---------- sets ---------- */
function usageOf(m) { return m[S.fmt] || m.s || m.d || null; }
function presetSet(id, pi) {
  const m = BY[id]; const u = usageOf(m);
  if (!u || !u.ps.length) {
    return {id, f: 0, item: null, ability: m.ab.length ? D.abilities[m.ab[0]][0] : null, nature: 'Serious', sp: [0, 0, 0, 0, 0, 0], moves: [], est: 1};
  }
  const p = u.ps[Math.min(pi || 0, u.ps.length - 1)];
  return {id, f: p.f || 0, item: p.i != null ? D.items[p.i][0] : null, ability: D.abilities[p.a][0], nature: D.natures[p.n][0], sp: p.s.slice(), moves: p.m.map(x => D.moves[x][0]), est: p.e};
}
function megaIndexForItem(m, item) {
  if (!m.mg || !item) return 0;
  const k = m.mg.findIndex(g => D.items[g.st][0] === item);
  return k >= 0 ? k + 1 : 0;
}
function mySet(k, forBattle) {
  const t = S.teams[S.team].mons[k]; if (!t) return null;
  const m = BY[t.id]; if (!m) return null;
  const f = megaIndexForItem(m, t.item);
  const s = Object.assign({}, t, {f: (forBattle && !S.b.myMega) ? 0 : f, boosts: {}, status: '', hp: 100});
  if (s.f === 0 && f) s.item = t.item; // holding the stone, not yet evolved
  return s;
}
function oppSet(k) {
  const o = S.opp[k]; if (!o) return null;
  const s = presetSet(o.id, o.p || 0);
  return Object.assign(s, {boosts: {}, status: '', hp: 100});
}
function formKo(s) { const m = BY[s.id]; return s.f && m.mg && m.mg[s.f - 1] ? m.mg[s.f - 1].ko : m.ko; }
function oppMoves(k) {
  const o = S.opp[k]; if (!o) return [];
  const m = BY[o.id], u = usageOf(m), s = presetSet(o.id, o.p || 0);
  const seen = new Set(), out = [];
  const add = (en, pct) => {
    if (seen.has(en)) return; const row = Eng.moveRow(en); if (!row || row[3] === 'X') return;
    seen.add(en); out.push({en, pct});
  };
  if (u) u.mv.forEach(([i, p]) => add(D.moves[i][0], p));
  s.moves.forEach(en => add(en, null));
  return out.slice(0, 7);
}

/* ---------- damage with a per-render cache ---------- */
let CACHE = new Map();
function dmg(att, def, move, mine, field) {
  const key = JSON.stringify([att, def, move, mine, field]);
  if (CACHE.has(key)) return CACHE.get(key);
  let r = null;
  try { r = Eng.damage(att, def, move, field, mine, {crit: field && field.crit}); } catch (e) { r = {err: e.message}; }
  CACHE.set(key, r); return r;
}
const WEATHER_AB = {'Drought': 'Sun', 'Drizzle': 'Rain', 'Sand Stream': 'Sand', 'Snow Warning': 'Snow'};
const TERRAIN_AB = {'Electric Surge': 'Electric', 'Grassy Surge': 'Grassy', 'Psychic Surge': 'Psychic', 'Misty Surge': 'Misty'};
const WEATHER_KO = {Sun: '쾌청', Rain: '비', Sand: '모래바람', Snow: '설경'};
const TERRAIN_KO = {Electric: '일렉트릭필드', Grassy: '그래스필드', Psychic: '사이코필드', Misty: '미스트필드'};
/* Weather and terrain: a manual choice wins; on '자동' the abilities of the two
   Pokémon on the field decide (if both set one, the slower one's comes in last and stays). */
function engField(my, op) {
  const f = S.field;
  const out = {weather: f.weather === 'auto' ? '' : f.weather, terrain: f.terrain === 'auto' ? '' : f.terrain, doubles: S.fmt === 'd', my: f.my, opp: f.opp, crit: f.crit, why: ''};
  if (my && op && (f.weather === 'auto' || f.terrain === 'auto')) {
    const abMy = Eng.abilityOf(my), abOp = Eng.abilityOf(op);
    const sMy = Eng.speed(my, f.my, {}), sOp = Eng.speed(op, f.opp, {});
    const order = sMy >= sOp ? [[my, abMy], [op, abOp]] : [[op, abOp], [my, abMy]];
    for (const [set, ab] of order) {
      if (f.weather === 'auto' && WEATHER_AB[ab]) { out.weather = WEATHER_AB[ab]; out.why = `${formKo(set)} ${abKo(ab)}`; }
      if (f.terrain === 'auto' && TERRAIN_AB[ab]) { out.terrain = TERRAIN_AB[ab]; out.whyT = `${formKo(set)} ${abKo(ab)}`; }
    }
  }
  return out;
}

/* ---------- 1:1 duel (used for the matrix and the pick advice) ---------- */
function duel(my, op, field) {
  const myMv = (my.moves || []).map(en => { const r = dmg(my, op, en, true, field); return r && !r.err && r.max ? {en, avg: (r.p1 + r.p2) / 2, prio: r.prio, r} : null; }).filter(Boolean);
  const opMv = op.__moves.map(en => { const r = dmg(op, my, en, false, field); return r && !r.err && r.max ? {en, avg: (r.p1 + r.p2) / 2, prio: r.prio, r} : null; }).filter(Boolean);
  const sMy = Eng.speed(my, field.my, field), sOp = Eng.speed(op, field.opp, field);
  const run = (myFirstOnTie) => {
    let a = 100, b = 100, turn = 0;
    const pick = (list, hpLeft, t) => {
      const ok = list.filter(x => !(t > 1 && FIRST_TURN_ONLY.has(x.en)));
      const kill = ok.filter(x => x.prio > 0 && x.avg >= hpLeft).sort((x, y) => y.avg - x.avg)[0];
      return kill || ok.slice().sort((x, y) => y.avg - x.avg)[0] || null;
    };
    while (turn < 8 && a > 0 && b > 0) {
      turn++;
      const mm = pick(myMv, b, turn), om = pick(opMv, a, turn);
      if (!mm && !om) break;
      let meFirst;
      const pm = mm ? mm.prio : -9, po = om ? om.prio : -9;
      if (pm !== po) meFirst = pm > po;
      else if (sMy !== sOp) meFirst = S.field.tr ? sMy < sOp : sMy > sOp;
      else meFirst = myFirstOnTie;
      const hitB = () => { if (mm) b -= mm.avg; }, hitA = () => { if (om) a -= om.avg; };
      if (meFirst) { hitB(); if (b > 0) hitA(); } else { hitA(); if (a > 0) hitB(); }
    }
    if (b <= 0 && a > 0) return 0.5 + 0.5 * a / 100;
    if (a <= 0 && b > 0) return -(0.5 + 0.5 * b / 100);
    return ((100 - b) - (100 - a)) / 200;
  };
  const score = sMy === sOp ? (run(true) + run(false)) / 2 : run(true);
  const best = l => l.slice().sort((x, y) => y.avg - x.avg)[0];
  return {score, my: best(myMv), op: best(opMv), sMy, sOp};
}
function matrix() {
  const mine = [0, 1, 2, 3, 4, 5].map(k => mySet(k, false));
  const opps = [0, 1, 2, 3, 4, 5].map(k => { const s = oppSet(k); if (s) s.__moves = oppMoves(k).map(x => x.en); return s; });
  const M = mine.map(a => opps.map(b => (a && b) ? duel(a, b, engField(a, b)) : null));
  return {mine, opps, M};
}
function combos(arr, k) {
  const out = [];
  const rec = (start, cur) => { if (cur.length === k) { out.push(cur.slice()); return; } for (let i = start; i < arr.length; i++) { cur.push(arr[i]); rec(i + 1, cur); cur.pop(); } };
  rec(0, []); return out;
}
function recommend(mx) {
  const myIdx = mx.mine.map((s, i) => s ? i : -1).filter(i => i >= 0);
  const opIdx = mx.opps.map((s, j) => s ? j : -1).filter(j => j >= 0);
  const k = S.fmt === 'd' ? 4 : 3;
  if (myIdx.length < k || !opIdx.length) return [];
  const w = {};
  opIdx.forEach(j => { const beats = myIdx.filter(i => mx.M[i][j].score < -0.1).length; w[j] = 1 + 0.6 * beats / myIdx.length; });
  const W = opIdx.reduce((a, j) => a + w[j], 0);
  const res = combos(myIdx, k).map(c => {
    const a = {}; opIdx.forEach(j => { a[j] = Math.max(...c.map(i => mx.M[i][j].score)); });
    const mean = opIdx.reduce((s, j) => s + w[j] * a[j], 0) / W, worst = Math.min(...opIdx.map(j => a[j]));
    const lead = c.slice().sort((x, y) => opIdx.reduce((s, j) => s + w[j] * mx.M[y][j].score, 0) - opIdx.reduce((s, j) => s + w[j] * mx.M[x][j].score, 0))[0];
    return {c, lead, a, score: mean + 0.35 * worst};
  }).sort((x, y) => y.score - x.score);
  return res.slice(0, 3);
}

/* ---------- rendering: team preview ---------- */
function slotHTML(k, mine) {
  if (mine) {
    const t = S.teams[S.team].mons[k];
    if (!t || !BY[t.id]) return `<button type="button" class="slot mine empty" data-act="goto-team">비어 있음<span class="meta">내 팀 탭에서 등록</span></button>`;
    const m = BY[t.id], f = megaIndexForItem(m, t.item);
    return `<div class="slot mine"><b>${esc(m.ko)}</b><span class="meta">${m.t.map(typeChip).join('')}${f ? '<span>메가 가능</span>' : ''}</span><span class="meta">${esc(itKo(t.item) || '도구 없음')}</span></div>`;
  }
  const o = S.opp[k];
  if (!o) return `<button type="button" class="slot empty" data-act="opp-pick" data-k="${k}">${k + 1}번 비어 있음<span class="meta">눌러서 직접 고르기</span></button>`;
  const m = BY[o.id];
  const low = o.conf != null && o.conf < 0.6;
  const alts = (o.alts || []).filter(a => a !== o.id).slice(0, 3);
  return `<div class="slot"><button type="button" class="slotbtn" data-act="opp-pick" data-k="${k}"><b>${esc(m.ko)}</b><span class="meta">${m.t.map(typeChip).join('')}${o.conf != null ? `<span class="conf${low ? ' low' : ''}">${low ? '확인 필요 ' : ''}${Math.round(o.conf * 100)}%</span>` : ''}</span></button>${alts.length ? `<span class="alts">${alts.map(a => `<button type="button" data-act="opp-alt" data-k="${k}" data-id="${a}">${esc(BY[a].ko)}</button>`).join('')}</span>` : ''}</div>`;
}
function renderPrev() {
  $('#opp-slots').innerHTML = [0, 1, 2, 3, 4, 5].map(k => slotHTML(k, false)).join('');
  $('#my-slots').innerHTML = [0, 1, 2, 3, 4, 5].map(k => slotHTML(k, true)).join('');
  const nOpp = S.opp.filter(Boolean).length, nMy = S.teams[S.team].mons.filter(Boolean).length;
  $('#opp-count').textContent = nOpp + ' / 6';
  $('#team-name').textContent = S.teams[S.team].name;
  $('#my-hint').textContent = nMy < (S.fmt === 'd' ? 4 : 3) ? '추천을 받으려면 내 팀을 먼저 등록해 주세요.' : '';
  CACHE = new Map();
  const box = $('#rec'), mxEl = $('#matrix');
  if (!nOpp || nMy < 1) {
    box.innerHTML = `<p class="hint">상대 포켓몬과 내 팀이 있으면 여기에 선출 3개 조합을 추천해요. 상대 세트는 사용률 1위 기준으로 가정해요.</p>`;
    mxEl.innerHTML = `<p class="hint">비어 있어요.</p>`; return;
  }
  const mx = matrix();
  const rec = recommend(mx);
  const k = S.fmt === 'd' ? 4 : 3;
  $('#rec-sub').textContent = `${S.fmt === 'd' ? '더블 6→4' : '싱글 6→3'} · 1:1 맞대면 시뮬레이션 기준`;
  if (!rec.length) box.innerHTML = `<p class="hint">내 팀이 ${k}마리 이상이어야 추천할 수 있어요.</p>`;
  else {
    box.innerHTML = rec.map((r, n) => {
      const order = [r.lead].concat(r.c.filter(i => i !== r.lead));
      const names = order.map(i => (i === r.lead ? '<b>선봉 ' : '<b>') + esc(BY[S.teams[S.team].mons[i].id].ko) + '</b>').join(' · ');
      const opIdx = Object.keys(r.a).map(Number);
      const sure = opIdx.filter(j => r.a[j] >= 0.5).map(j => BY[S.opp[j].id].ko);
      const weak = opIdx.filter(j => r.a[j] < 0).map(j => BY[S.opp[j].id].ko);
      const pct = Math.max(4, Math.min(100, Math.round((r.score + 1) * 50)));
      return `<div style="border-top:${n ? '1px solid var(--line)' : '0'};padding:${n ? '10px' : '0'} 0 8px">
        <div class="row" style="justify-content:space-between"><span>${n + 1}안 · ${names}</span><span class="num" style="font-weight:700">${pct}점</span></div>
        <div class="bar" style="--c:var(--mine);margin:6px 0"><b style="width:${pct}%"></b></div>
        <p class="hint" style="margin:0">${sure.length ? '확실히 잡음: ' + esc(sure.join(', ')) : '확실히 잡는 상대 없음'}${weak.length ? ' · <span style="color:var(--bad)">못 이김: ' + esc(weak.join(', ')) + '</span>' : ''}</p>
        <button type="button" class="btn small blue" style="margin-top:6px" data-act="use-rec" data-c="${r.c.join(',')}" data-lead="${r.lead}">이 선출로 배틀 보기</button></div>`;
    }).join('');
  }
  // matrix
  const opIdx = mx.opps.map((s, j) => s ? j : -1).filter(j => j >= 0);
  const myIdx = mx.mine.map((s, i) => s ? i : -1).filter(i => i >= 0);
  const short = s => s.length > 5 ? s.slice(0, 4) + '…' : s;
  let h = `<div class="scroll"><table class="mx" style="border-collapse:separate;border-spacing:3px;font-size:12.5px;width:100%"><thead><tr><th></th>${opIdx.map(j => `<th style="color:var(--opp);font-weight:700;padding:2px">${esc(short(BY[mx.opps[j].id].ko))}</th>`).join('')}</tr></thead><tbody>`;
  myIdx.forEach(i => {
    h += `<tr><th style="text-align:left;color:var(--mine);padding:2px 4px;white-space:nowrap">${esc(short(BY[mx.mine[i].id].ko))}</th>`;
    opIdx.forEach(j => {
      const d = mx.M[i][j], s = d.score;
      const bg = s >= 0.5 ? 'var(--good)' : s > 0.05 ? 'color-mix(in srgb,var(--good) 45%,var(--panel))' : s < -0.5 ? 'var(--bad)' : s < -0.05 ? 'color-mix(in srgb,var(--bad) 45%,var(--panel))' : 'var(--panel2)';
      const fg = Math.abs(s) >= 0.5 ? '#fff' : 'var(--ink)';
      const t = s >= 0.5 ? '승' : s > 0.05 ? '우세' : s < -0.5 ? '패' : s < -0.05 ? '열세' : '비등';
      h += `<td><button type="button" data-act="mx" data-i="${i}" data-j="${j}" style="width:100%;min-height:38px;border:0;border-radius:8px;background:${bg};color:${fg};font-size:12.5px;font-weight:700">${t}</button></td>`;
    });
    h += '</tr>';
  });
  h += `</tbody></table></div><p class="hint" id="mx-note">칸을 누르면 그 맞대면의 주력기와 스피드를 보여 줘요.</p>`;
  mxEl.innerHTML = h;
  S._mx = mx;
}
function mxNote(i, j) {
  const mx = S._mx; if (!mx) return;
  const d = mx.M[i][j], a = mx.mine[i], b = mx.opps[j];
  const part = (x, who) => x ? `${who} ${mvKo(x.en)} ${x.r.p1}~${x.r.p2}% (${x.r.ko.text})` : `${who} 유효타 없음`;
  const sp = d.sMy === d.sOp ? `스피드 동속 ${d.sMy}` : `스피드 ${d.sMy} 대 ${d.sOp} (${(S.field.tr ? d.sMy < d.sOp : d.sMy > d.sOp) ? '내가 먼저' : '상대가 먼저'})`;
  $('#mx-note').innerHTML = `<b>${esc(formKo(a))} 대 ${esc(formKo(b))}</b> · ${esc(part(d.my, '내'))} · ${esc(part(d.op, '상대'))} · ${esc(sp)}`;
}

/* ---------- rendering: battle ---------- */
function battleSides() {
  const team = S.teams[S.team].mons;
  const myList = (S.picks.length ? S.picks : [0, 1, 2, 3, 4, 5]).filter(i => team[i]);
  const opList = [0, 1, 2, 3, 4, 5].filter(j => S.opp[j]);
  if (myList.length && !myList.includes(S.b.my)) S.b.my = myList[0];
  if (opList.length && !opList.includes(S.b.opp)) S.b.opp = opList[0];
  return {myList, opList};
}
function renderBattle() {
  CACHE = new Map();
  const {myList, opList} = battleSides();
  const team = S.teams[S.team].mons;
  $('#pick-my').innerHTML = myList.length ? myList.map(i => `<button type="button" class="chip mine${i === S.b.my ? ' on' : ''}" data-act="b-my" data-i="${i}" aria-pressed="${i === S.b.my}">${esc(BY[team[i].id].ko)}</button>`).join('') : '<span class="hint">내 팀을 먼저 등록해 주세요.</span>';
  $('#pick-opp').innerHTML = opList.length ? opList.map(j => `<button type="button" class="chip opp${j === S.b.opp ? ' on' : ''}" data-act="b-opp" data-j="${j}" aria-pressed="${j === S.b.opp}">${esc(BY[S.opp[j].id].ko)}</button>`).join('') : '<span class="hint">선출 탭에서 상대 팀을 넣어 주세요.</span>';
  if (!myList.length || !opList.length) { $('#vs').innerHTML = ''; $('#speed').innerHTML = ''; $('#dm-my').innerHTML = ''; $('#dm-opp').innerHTML = ''; return; }
  const my = mySet(S.b.my, true), op = oppSet(S.b.opp);
  my.hp = S.b.myHP; op.hp = S.b.oppHP; my.boosts = S.b.myB; op.boosts = S.b.oppB; my.status = S.b.myStat; op.status = S.b.oppStat;
  const field = engField(my, op);
  const fxLine = [field.weather ? `날씨 ${WEATHER_KO[field.weather]}${field.why ? ' (' + field.why + ')' : ''}` : '', field.terrain ? `${TERRAIN_KO[field.terrain]}${field.whyT ? ' (' + field.whyT + ')' : ''}` : '', S.field.tr ? '트릭룸' : ''].filter(Boolean).join(' · ');
  $('#fx summary').textContent = '날씨·필드·랭크 변화·상태' + (fxLine ? ' — ' + fxLine : '');
  const om = BY[op.id], u = usageOf(om), o = S.opp[S.b.opp];
  const tm = team[S.b.my], mm = BY[tm.id], canMega = megaIndexForItem(mm, tm.item) > 0;
  $('#vs').innerHTML = `
  <div class="side mine"><b>${esc(formKo(my))}</b>
    <span class="set">${esc([itKo(tm.item) || '도구 없음', abKo(Eng.abilityOf(my)), naKo(my.nature), spText(my.sp)].join(' · '))}</span>
    ${canMega ? `<label class="tog"><input type="checkbox" data-act="my-mega" ${S.b.myMega ? 'checked' : ''}>메가진화 후</label>` : ''}
    <div class="hp"><span>HP</span><input type="range" min="1" max="100" value="${S.b.myHP}" data-act="my-hp" aria-label="내 남은 HP"><span class="num">${S.b.myHP}%</span></div></div>
  <div class="side opp"><b>${esc(formKo(op))}</b>
    <span class="set">${esc([itKo(op.item) || '도구 미상', abKo(Eng.abilityOf(op)), naKo(op.nature), spText(op.sp)].join(' · '))}${op.est ? ' <span class="est">추정</span>' : ''}</span>
    ${u && u.ps.length > 1 ? `<div class="presets">${u.ps.map((p, n) => `<button type="button" data-act="opp-preset" data-n="${n}" aria-pressed="${(o.p || 0) === n}">${esc(p.f ? BY[op.id].mg[p.f - 1].ko : (p.i != null ? D.items[p.i][1] : (p.r || '세트 ' + (n + 1))))}${p.p ? ' ' + p.p + '%' : ''}</button>`).join('')}</div>` : ''}
    <div class="hp"><span>HP</span><input type="range" min="1" max="100" value="${S.b.oppHP}" data-act="opp-hp" aria-label="상대 남은 HP"><span class="num">${S.b.oppHP}%</span></div></div>`;
  // speed
  const sMy = Eng.speed(my, field.my, field), sOp = Eng.speed(op, field.opp, field);
  const tiers = Eng.speedTiers(op.id, op.f);
  const mult = (op.item === 'Choice Scarf' ? 1.5 : 1) * Eng.stageMul(op.boosts.spe) * (S.field.opp.tailwind ? 2 : 1) * (op.status === 'par' ? 0.5 : 1);
  const tMax = Math.floor(tiers.max * mult), tMin = Math.floor(tiers.min * mult), tr = S.field.tr;
  let verdict, cls;
  const faster = (x, y) => tr ? x < y : x > y;
  if (faster(sMy, Math.max(tMax, Math.floor(tiers.max * 1.5)))) { verdict = '어떤 배분·스카프라도 내가 먼저'; cls = 'good'; }
  else if (faster(sMy, tMax)) { verdict = '스카프만 아니면 내가 먼저'; cls = 'good'; }
  else if (sMy === sOp) { verdict = '가정한 배분이면 동속(50%)'; cls = 'warn'; }
  else if (faster(sMy, sOp)) { verdict = '가정한 배분이면 내가 먼저, 최속이면 역전'; cls = 'warn'; }
  else if (!faster(sMy, tMin) && sMy !== tMin) { verdict = '어떤 배분이라도 상대가 먼저'; cls = 'bad'; }
  else { verdict = '가정한 배분이면 상대가 먼저'; cls = 'bad'; }
  $('#speed').innerHTML = `스피드 <b class="num">${sMy}</b> 대 <b class="num">${sOp}</b>${tr ? ' (트릭룸)' : ''} · <b class="${cls}">${verdict}</b>
    <div class="tiers num">상대 ${esc(formKo(op))} 실수치: 최속 ${tiers.max} · 준속 ${tiers.neutral} · 무투자 ${tiers.zero} · 최느 ${tiers.min}${mult !== 1 ? ` (현재 보정 ×${+mult.toFixed(2)} 적용 시 ${tMin}~${tMax})` : ''} · 스카프 최속 ${Math.floor(tiers.max * 1.5)}</div>`;
  // damage lists
  CUR_WEATHER = field.weather;
  const row = (r, en, pctUse, attackerMine) => {
    const k = Eng.moveRow(en);
    if (!r) return '';
    if (r.err) return `<div class="dmr"><span class="mv">${esc(mvKo(en))}</span><span class="hint">계산 불가: ${esc(r.err)}</span><span></span></div>`;
    const hpLeft = attackerMine ? S.b.oppHP : S.b.myHP;
    const koCls = r.ko.n === 1 && r.ko.chance >= 0.999 ? (attackerMine ? 'ko1' : 'kobad') : r.ko.n === 1 ? 'ko2' : 'ko3';
    const charge = chargeNote(en);
    const col = attackerMine ? 'var(--mine)' : 'var(--opp)';
    return `<div class="dmr"><span class="mv">${esc(mvKo(en))}${k ? ' ' + typeChip(k[2]) : ''}<small>${pctUse != null ? '사용률 ' + pctUse + '%' : (k && k[4] ? '위력 ' + k[4] : '')}${r.prio > 0 ? ' · 선공기' : ''}${charge ? ' · ' + charge : ''}</small></span>
      <span class="bar" style="--c:${col}"><i style="width:${Math.min(100, r.p2)}%"></i><b style="width:${Math.min(100, r.p1)}%"></b><span class="hpmark" style="left:${Math.min(99.5, hpLeft)}%"></span></span>
      <span class="pc num">${r.max ? r.p1 + '~' + r.p2 + '%' : '0%'}<em class="${koCls}">${esc(r.ko.text)}</em></span></div>`;
  };
  const myRows = (tm.moves || []).map(en => { const r = dmg(my, op, en, true, field); return r ? {en, r} : null; }).filter(Boolean)
    .sort((a, b) => (b.r.p2 || 0) - (a.r.p2 || 0));
  $('#dm-my').innerHTML = myRows.length ? myRows.map(x => row(x.r, x.en, null, true)).join('') : '<p class="hint">공격 기술이 없어요. 내 팀 탭에서 기술을 넣어 주세요.</p>';
  $('#atk-sub').textContent = `${formKo(my)} → ${formKo(op)}`;
  const opRows = oppMoves(S.b.opp).map(x => ({en: x.en, pct: x.pct, r: dmg(op, my, x.en, false, field)})).filter(x => x.r);
  $('#dm-opp').innerHTML = opRows.length ? opRows.map(x => row(x.r, x.en, x.pct, false)).join('') : '<p class="hint">상대 공격 기술 정보가 없어요.</p>';
  $('#def-sub').textContent = `${formKo(op)} → ${formKo(my)} · ${u ? srcLabel(u) : ''}`;
}
let CUR_WEATHER = '';
function chargeNote(en) {
  const w = CUR_WEATHER;
  if ((en === 'Solar Beam' || en === 'Solar Blade') && w !== 'Sun') return '충전 1턴';
  if (en === 'Electro Shot' && w !== 'Rain') return '충전 1턴(특공↑)';
  if (['Meteor Beam', 'Sky Attack', 'Skull Bash', 'Fly', 'Dig', 'Dive', 'Bounce', 'Phantom Force', 'Shadow Force', 'Freeze Shock', 'Ice Burn', 'Razor Wind'].includes(en)) return '충전 1턴';
  return '';
}
function srcLabel(u) { return u.src === 'o' ? '공식 통계 사용률' : u.src === 's' ? '쇼다운 래더 사용률' : '통계 없음, 추정 기술'; }
function renderFx() {
  const f = S.field, b = S.b;
  const sel = (act, label, val, opts) => `<label>${label}<select data-act="${act}">${opts.map(([v, t]) => `<option value="${v}"${String(v) === String(val) ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
  const stages = [6, 5, 4, 3, 2, 1, 0, -1, -2, -3, -4, -5, -6].map(n => [n, (n > 0 ? '+' : '') + n]);
  const tog = (act, label, on) => `<label class="tog"><input type="checkbox" data-act="${act}" ${on ? 'checked' : ''}>${label}</label>`;
  const status = [['', '없음'], ['brn', '화상'], ['par', '마비'], ['psn', '독'], ['tox', '맹독'], ['slp', '잠듦']];
  let h = sel('f-weather', '날씨', f.weather, [['auto', '자동(특성 기준)'], ['', '없음'], ['Sun', '쾌청'], ['Rain', '비'], ['Sand', '모래바람'], ['Snow', '설경']]) +
    sel('f-terrain', '필드', f.terrain, [['auto', '자동(특성 기준)'], ['', '없음'], ['Electric', '일렉트릭필드'], ['Grassy', '그래스필드'], ['Psychic', '사이코필드'], ['Misty', '미스트필드']]) +
    tog('f-tr', '트릭룸', f.tr) + tog('f-crit', '급소 가정', f.crit);
  for (const side of ['my', 'opp']) {
    const nm = side === 'my' ? '내' : '상대';
    h += tog(`s-${side}-reflect`, `${nm} 리플렉터`, f[side].reflect) + tog(`s-${side}-light`, `${nm} 빛의장막`, f[side].light) +
      tog(`s-${side}-aurora`, `${nm} 오로라베일`, f[side].aurora) + tog(`s-${side}-tailwind`, `${nm} 순풍`, f[side].tailwind);
    const B = side === 'my' ? b.myB : b.oppB;
    for (const [k, l] of [['atk', 'A'], ['def', 'B'], ['spa', 'C'], ['spd', 'D'], ['spe', 'S']]) h += sel(`boost-${side}-${k}`, `${nm} ${l} 랭크`, B[k] || 0, stages);
    h += sel(`st-${side}`, `${nm} 상태`, side === 'my' ? b.myStat : b.oppStat, status);
  }
  h += `<button type="button" class="btn small" data-act="fx-reset">모두 초기화</button>`;
  $('#fxg').innerHTML = h;
}

/* ---------- rendering: team editor ---------- */
function renderTeam() {
  $('#team-sel').innerHTML = S.teams.map((t, i) => `<option value="${i}"${i === S.team ? ' selected' : ''}>${esc(t.name)}</option>`).join('');
  const mons = S.teams[S.team].mons;
  $('#editor').innerHTML = mons.map((t, k) => {
    if (!t || !BY[t.id]) return `<div class="edslot"><div class="hd"><b>${k + 1}번</b><button type="button" class="btn small blue" data-act="ed-mon" data-k="${k}">포켓몬 고르기</button></div></div>`;
    const m = BY[t.id], u = usageOf(m);
    const total = t.sp.reduce((a, b) => a + (+b || 0), 0);
    const abOpts = m.ab.map(i => D.abilities[i][0]);
    const f = megaIndexForItem(m, t.item);
    return `<div class="edslot"><div class="hd"><b>${esc(m.ko)}</b>${m.t.map(typeChip).join('')}${f ? `<span class="hint" style="margin:0">→ ${esc(m.mg[f - 1].ko)}</span>` : ''}
      <button type="button" class="btn small" data-act="ed-mon" data-k="${k}">바꾸기</button><button type="button" class="btn small" data-act="ed-del" data-k="${k}">빼기</button></div>
      ${u && u.ps.length ? `<div class="presets">${u.ps.map((p, n) => `<button type="button" data-act="ed-preset" data-k="${k}" data-n="${n}">${esc(p.f ? m.mg[p.f - 1].ko : (p.i != null ? D.items[p.i][1] : (p.r || '세트')))} 세트로 채우기</button>`).join('')}</div>` : ''}
      <div class="fields">
        <label>도구<button type="button" class="pickbtn" data-act="ed-item" data-k="${k}">${esc(itKo(t.item) || '없음')}</button></label>
        <label>특성<select data-act="ed-ab" data-k="${k}">${abOpts.map(a => `<option value="${esc(a)}"${a === t.ability ? ' selected' : ''}>${esc(abKo(a))}</option>`).join('')}</select></label>
        <label style="grid-column:1/-1">성격<select data-act="ed-nat" data-k="${k}">${D.natures.map(r => `<option value="${r[0]}"${r[0] === t.nature ? ' selected' : ''}>${esc(natureLabel(r[0]))}</option>`).join('')}</select></label>
      </div>
      <div class="spg">${SL.map((l, i) => `<label>${l}<input type="number" inputmode="numeric" min="0" max="32" value="${t.sp[i] || 0}" data-act="ed-sp" data-k="${k}" data-i="${i}" aria-label="${l} 능력 포인트"></label>`).join('')}</div>
      <span class="sptot num${total > 66 ? ' bad' : ''}">능력 포인트 합계 ${total} / 66${total > 66 ? ' (초과)' : ''} · 실수치 ${Eng.stats(Object.assign({}, t, {f})).join('-')}</span>
      <div class="mvg">${[0, 1, 2, 3].map(i => `<button type="button" class="pickbtn" data-act="ed-move" data-k="${k}" data-i="${i}">${esc(t.moves[i] ? mvKo(t.moves[i]) : '기술 ' + (i + 1))}</button>`).join('')}</div>
    </div>`;
  }).join('');
}

/* ---------- rendering: info ---------- */
const HOWTO_APP = [
  "'내 팀' 탭에서 팀을 한 번 등록해요. 포켓몬만 고르면 사용률 1위 세트가 자동으로 채워져요.",
  "포켓몬 챔피언스를 켜면 왼쪽에 '어시' 버튼이 떠요. 끌어서 옮길 수 있고, 누르면 패널이 열려요.",
  "팀 미리보기 화면에서 상대 6마리를 자동으로 읽고, 예상 선출·선봉과 내 추천 선출을 보여 줘요. 틀린 칸은 패널에서 눌러 고치면 다음부터 기억해요.",
  "배틀 중에는 기술 버튼 옆에 대미지가 뜨고, 기술을 쓰면 난수·실수치·결정력이 위쪽에 잠깐 떠요. 패널에서 기술을 누르면 난수 16개와 계산식이 다 나와요.",
  "상대 포켓몬이 나오면 많이 쓰는 기술과 도구를 사용률과 함께 보여 줘요.",
].map(t => `<li>${t}</li>`).join('');
function renderInfo() {
  const m = DATA.meta;
  const gh = /github\.io$/.test(location.hostname);
  let app = null; if (APP) { try { app = JSON.parse(APP.info()); } catch (e) { app = {}; } }
  const ghRepo = gh ? 'https://github.com/' + location.hostname.split('.')[0] + '/' + (location.pathname.split('/')[1] || '') + '/releases/latest' : '';
  const here = app ? `안드로이드 앱 ${esc(app.app || '')} · 데이터는 앱이 알아서 받아요${app.needApk ? ` <button type="button" class="btn small blue" data-act="app-apk">새 앱 받기</button>` : ''}`
    : gh ? `GitHub 버전 · 매주 자동 갱신 · <a href="${esc(ghRepo)}" target="_blank" rel="noopener">안드로이드 앱 받기</a>` : '미리보기 버전 · 데이터가 바뀌면 다시 게시해야 갱신';
  if (app) { const ho = $('#howto'); if (ho && !ho.dataset.app) { ho.dataset.app = '1'; ho.innerHTML = HOWTO_APP; } }
  $('#kv').innerHTML = `<dt>이 페이지</dt><dd>${here}</dd><dt>레귤레이션</dt><dd>${esc(m.reg)} (${esc(m.formats.s || '')})</dd><dt>데이터 빌드</dt><dd class="num">${esc(m.built)} · 버전 ${esc(m.version)}</dd><dt>포켓몬</dt><dd class="num">${DATA.mons.length}마리 · 메가진화 ${DATA.mons.reduce((a, x) => a + (x.mg ? x.mg.length : 0), 0)}종</dd><dt>계산 엔진</dt><dd>${Eng.compat() ? '@smogon/calc 0.12.0 (공개 배포판) + M-D 규칙 보정' : esc(m.engine)}</dd>`;
  $('#src').innerHTML = m.sources.map(s => `<li>${esc(s.label)}<small>${esc([s.date, s.note].filter(Boolean).join(' · '))}</small></li>`).join('') +
    `<li>통계가 아직 없는 포켓몬 ${m.newThisReg.length}마리는 쇼다운 랜덤배틀 세트로 기술을 추정했어요<small>${esc(m.newThisReg.map(en => { const x = DATA.mons.find(y => y.en === en); return x ? x.ko : en; }).join(', '))}</small></li>` +
    `<li>한국어 명칭: 공식 통계 표기, PokeAPI<small>메가싸리용 특성 'Special Order'는 공식 한국어 명칭을 아직 확인하지 못해 가칭으로 적었어요</small></li>`;
  const nRef = Object.values(R.refs).reduce((a, x) => a + x.length, 0);
  $('#learn-sum').textContent = `이 기기에서 확인한 포켓몬 ${Object.keys(R.refs).length}종(모습 ${nRef}개), 타입 아이콘 색 ${Object.keys(R.typeLab).length}종을 기억하고 있어요.${R.calib ? ' 수동으로 지정한 인식 영역이 있어요.' : ''}`;
}

function render() {
  $$('.view').forEach(v => { v.hidden = v.id !== 'v-' + S.tab; });
  $$('.tabs button').forEach(b => b.setAttribute('aria-current', b.dataset.tab === S.tab ? 'page' : 'false'));
  $$('.seg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.fmt === S.fmt)));
  if (S.tab === 'prev') renderPrev();
  if (S.tab === 'battle') { renderBattle(); renderFx(); }
  if (S.tab === 'team') renderTeam();
  if (S.tab === 'info') renderInfo();
  save();
}

/* ---------- search sheet ---------- */
let sheetPick = null, sheetList = [];
function openSheet(title, list, onPick) {
  sheetPick = onPick; sheetList = list;
  $('#sheet-title').textContent = title;
  $('#sheet-q').value = '';
  drawSheet('');
  $('#sheet').hidden = false;
  setTimeout(() => $('#sheet-q').focus(), 50);
}
function drawSheet(q) {
  const res = searchList(sheetList, q);
  $('#sheet-res').innerHTML = res.length ? res.map(it => `<button type="button" data-key="${esc(it.key)}">${it.html || esc(it.ko)}<span class="sub">${esc(it.sub || '')}</span>${it.rank ? `<span class="r num">${it.rank < 900 ? it.rank + '위' : ''}</span>` : ''}</button>`).join('') : '<p class="hint">찾는 이름이 없어요.</p>';
}
function closeSheet() { $('#sheet').hidden = true; sheetPick = null; }
function monList() {
  return DATA.mons.map(m => ({key: m.id, ko: m.ko, en: m.en, rank: (m[S.fmt] && m[S.fmt].rank) || 900, html: `${esc(m.ko)} ${m.t.map(typeChip).join('')}`, sub: m.en}));
}
function moveList(id) {
  const m = BY[id];
  return m.ls.map(i => D.moves[i]).map(r => ({key: r[0], ko: r[1], en: r[0], rank: 900, html: `${esc(r[1])} ${typeChip(r[2])}`, sub: (r[3] === 'P' ? '물리' : r[3] === 'S' ? '특수' : '변화') + (r[4] ? ' · 위력 ' + r[4] : '')}));
}
function itemList() {
  return [{key: '', ko: '도구 없음', en: 'none', rank: 1}].concat(D.items.map(r => ({key: r[0], ko: r[1], en: r[0], rank: 900, sub: r[0]})));
}

/* ---------- recognition ---------- */
function candidates() {
  return DATA.mons.map(m => { const rk = (m.s && m.s.rank) || (m.d && m.d.rank); return {id: m.id, t: m.t, prior: rk ? Math.max(0, 1 - Math.log(rk) / Math.log(300)) : 0.03}; });
}
async function handleImage(file) {
  const msg = $('#scan-msg');
  msg.textContent = '인식하는 중…';
  try {
    const img = await Recog.loadFile(file);
    const res = Recog.analyze(img, {region: R.calib, learnedTypes: R.typeLab});
    if (!res.ok) { msg.textContent = '상대 카드 6장을 찾지 못했어요. 아래 사진에서 상대 포켓몬 6칸을 감싸도록 손가락으로 네모를 그려 주세요.'; showCalib(img); return; }
    const cands = candidates();
    S.scan = {cards: res.cards};
    res.cards.forEach((c, k) => {
      const top = Recog.rank(c, cands, R.refs, null);
      if (!top.length) return;
      S.opp[k] = {id: top[0].id, p: 0, conf: top[0].p, alts: top.slice(0, 4).map(x => x.id)};
    });
    const unsure = S.opp.filter(o => o && o.conf < 0.6).length;
    msg.textContent = `6마리를 읽었어요${res.how === 'region' ? '(지정 영역)' : ''}. ${unsure ? '확신이 낮은 칸 ' + unsure + '개는 아래 후보를 눌러 바로잡아 주세요. ' : ''}맞으면 '이대로 확정'을 눌러 주세요. 확정하면 다음부터 더 정확해져요.`;
    $('#calib-box').innerHTML = `<div class="row" style="margin-top:10px"><button type="button" class="btn blue" data-act="confirm-scan">이대로 확정</button><button type="button" class="btn small" data-act="recalib">인식 영역 다시 지정</button></div>`;
    S._lastImg = img;
    render();
  } catch (e) {
    msg.textContent = '이미지를 읽지 못했어요: ' + e.message;
  }
}
function learnFromScan() {
  if (!S.scan) return 0;
  let n = 0;
  S.scan.cards.forEach((c, k) => {
    const o = S.opp[k]; if (!o || !c.feat) return;
    const list = R.refs[o.id] || (R.refs[o.id] = []);
    list.push(c.feat); while (list.length > 4) list.shift();
    const types = BY[o.id].t;
    if (c.types.length === types.length) {
      const order = c.types.length === 2 && c.types[0].t === types[1] && c.types[1].t === types[0] ? [1, 0] : [0, 1];
      c.types.forEach((ic, i) => {
        const t = types[order[i]]; if (!t || !ic.lab) return;
        const prev = R.typeLab[t];
        R.typeLab[t] = prev ? prev.map((v, z) => Math.round((v * 0.7 + ic.lab[z] * 0.3) * 10) / 10) : ic.lab.slice();
      });
    }
    n++;
  });
  saveR();
  S.scan = null;
  return n;
}
function showCalib(img) {
  const box = $('#calib-box');
  box.innerHTML = `<div class="calib"><canvas id="calib-cv"></canvas></div><div class="row" style="margin-top:8px"><button type="button" class="btn blue" data-act="calib-apply" disabled>이 영역으로 인식</button><button type="button" class="btn small" data-act="calib-cancel">취소</button></div>`;
  const cv = $('#calib-cv'), W = Math.min(1100, img.width || img.naturalWidth), H = Math.round(W * (img.height || img.naturalHeight) / (img.width || img.naturalWidth));
  cv.width = W; cv.height = H;
  const cx = cv.getContext('2d');
  const draw = r => {
    cx.drawImage(img, 0, 0, W, H);
    if (r) { cx.fillStyle = 'rgba(196,23,61,.25)'; cx.strokeStyle = '#ff6a86'; cx.lineWidth = 3; const x = Math.min(r[0], r[2]), y = Math.min(r[1], r[3]); cx.fillRect(x, y, Math.abs(r[2] - r[0]), Math.abs(r[3] - r[1])); cx.strokeRect(x, y, Math.abs(r[2] - r[0]), Math.abs(r[3] - r[1])); }
  };
  draw(null);
  setTimeout(() => cv.scrollIntoView({behavior: 'smooth', block: 'center'}), 50);
  let r = null, down = false;
  const pos = e => { const b = cv.getBoundingClientRect(); return [(e.clientX - b.left) / b.width * W, (e.clientY - b.top) / b.height * H]; };
  cv.addEventListener('pointerdown', e => { down = true; cv.setPointerCapture(e.pointerId); const p = pos(e); r = [p[0], p[1], p[0], p[1]]; draw(r); });
  cv.addEventListener('pointermove', e => { if (!down) return; const p = pos(e); r[2] = p[0]; r[3] = p[1]; draw(r); });
  cv.addEventListener('pointerup', () => { down = false; const ok = r && Math.abs(r[2] - r[0]) > 20 && Math.abs(r[3] - r[1]) > 40; $('[data-act=calib-apply]').disabled = !ok; });
  S._calib = {img, get: () => r ? [Math.min(r[0], r[2]) / W, Math.min(r[1], r[3]) / H, Math.max(r[0], r[2]) / W, Math.max(r[1], r[3]) / H] : null};
}

/* ---------- team text import/export ---------- */
function lookupName(kind, raw) {
  const s = String(raw || '').trim(); if (!s) return null;
  const n = norm(s), id = toID(s);
  if (kind === 'mon') {
    for (const m of DATA.mons) { if (m.id === id || toID(m.en) === id || norm(m.ko) === n) return {id: m.id, f: 0}; }
    for (const m of DATA.mons) { if (id.startsWith(m.id) && /^(shield|average|curly|male|m)$/.test(id.slice(m.id.length))) return {id: m.id, f: 0}; }
    for (const m of DATA.mons) for (let i = 0; m.mg && i < m.mg.length; i++) if (toID(m.mg[i].en) === id || norm(m.mg[i].ko) === n) return {id: m.id, f: i + 1};
    return null;
  }
  const tab = {move: D.moves, item: D.items, ability: D.abilities, nature: D.natures}[kind];
  const r = tab.find(x => toID(x[0]) === id || norm(x[1]) === n);
  return r ? r[0] : null;
}
function parseSP(txt) {
  const sp = [0, 0, 0, 0, 0, 0];
  const t = txt.trim();
  let m = t.match(/^(\d+)\s*\/\s*(\d+)\s*\/\s*(\d+)\s*\/\s*(\d+)\s*\/\s*(\d+)\s*\/\s*(\d+)$/);
  if (m) return m.slice(1).map(Number);
  const re1 = /(\d+)\s*(HP|Atk|Def|SpA|SpD|Spe)/gi, map1 = {hp: 0, atk: 1, def: 2, spa: 3, spd: 4, spe: 5};
  let hit = false;
  while ((m = re1.exec(t))) { sp[map1[m[2].toLowerCase()]] = +m[1]; hit = true; }
  if (hit) return sp;
  const re2 = /([HABCDS])\s*(\d+)/g, map2 = {H: 0, A: 1, B: 2, C: 3, D: 4, S: 5};
  while ((m = re2.exec(t))) { sp[map2[m[1]]] = +m[2]; hit = true; }
  return hit ? sp : null;
}
function evToSP(sp) {
  if (sp.every(v => v <= 32) && sp.reduce((a, b) => a + b, 0) <= 66) return sp;
  return sp.map(v => v < 4 ? 0 : Math.min(32, 1 + Math.floor((v - 4) / 8)));
}
function importText(txt) {
  const blocks = txt.replace(/\r/g, '').split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
  const out = [], miss = [];
  for (const b of blocks.slice(0, 6)) {
    const lines = b.split('\n').map(l => l.trim()).filter(Boolean);
    let head = lines[0].replace(/\((M|F|남|여|♂|♀)\)/g, '');
    let [namePart, itemPart] = head.split('@').map(x => (x || '').trim());
    const nick = namePart.match(/\(([^)]+)\)\s*$/); if (nick) namePart = nick[1];
    const mon = lookupName('mon', namePart);
    if (!mon) { miss.push('포켓몬 ' + namePart); continue; }
    const m = BY[mon.id];
    const set = {id: mon.id, item: itemPart ? lookupName('item', itemPart) : null, ability: null, nature: null, sp: [0, 0, 0, 0, 0, 0], moves: []};
    if (itemPart && !set.item) miss.push('도구 ' + itemPart);
    if (mon.f && !set.item) set.item = D.items[m.mg[mon.f - 1].st][0];
    for (const l of lines.slice(1)) {
      let mm;
      if ((mm = l.match(/^(Ability|특성)\s*[:：]\s*(.+)$/i))) { set.ability = lookupName('ability', mm[2]); if (!set.ability) miss.push('특성 ' + mm[2]); }
      else if ((mm = l.match(/^(EVs|SPs?|Stat Points|능력\s*포인트|능력치|노력치|배분)\s*[:：]\s*(.+)$/i))) { const sp = parseSP(mm[2]); if (sp) set.sp = evToSP(sp); }
      else if ((mm = l.match(/^(\S+)\s+Nature$/i)) || (mm = l.match(/^(?:성격)\s*[:：]\s*(.+)$/)) || (mm = l.match(/^(\S+)\s*성격$/))) { set.nature = lookupName('nature', mm[1]); }
      else if ((mm = l.match(/^[-–•]\s*(.+)$/))) { const mv = lookupName('move', mm[1].replace(/\[.*\]$/, '')); if (mv) set.moves.push(mv); else miss.push('기술 ' + mm[1]); }
      else if (!set.ability && /^[^:：]+$/.test(l) && lookupName('ability', l)) set.ability = lookupName('ability', l);
    }
    if (!set.ability) set.ability = D.abilities[m.ab[0]][0];
    if (!set.nature) set.nature = 'Serious';
    set.moves = set.moves.slice(0, 4);
    out.push(set);
  }
  return {out, miss};
}
function exportText() {
  return S.teams[S.team].mons.filter(Boolean).map(t => {
    const m = BY[t.id]; const sp = t.sp.map((v, i) => v ? `${v} ${['HP', 'Atk', 'Def', 'SpA', 'SpD', 'Spe'][i]}` : '').filter(Boolean).join(' / ');
    return `${m.en}${t.item ? ' @ ' + t.item : ''}\nAbility: ${t.ability || ''}\nLevel: 50\n${sp ? 'EVs: ' + sp + '\n' : ''}${t.nature || 'Serious'} Nature\n${t.moves.map(x => '- ' + x).join('\n')}`;
  }).join('\n\n');
}

/* ---------- events ---------- */
function setTab(t) { S.tab = t; render(); window.scrollTo(0, 0); }
function editSlot(k, fn) { const mons = S.teams[S.team].mons; fn(mons, k); render(); }
document.addEventListener('click', e => {
  const t = e.target.closest('[data-tab],[data-fmt],[data-act],#sheet-res button[data-key]');
  if (!t) return;
  if (t.dataset.tab) return setTab(t.dataset.tab);
  if (t.dataset.fmt) { S.fmt = t.dataset.fmt; S.opp.forEach(o => { if (o) o.p = 0; }); return render(); }
  if (t.dataset.key != null && t.closest('#sheet-res')) { const f = sheetPick; const key = t.dataset.key; closeSheet(); if (f) f(key); return; }
  const a = t.dataset.act, k = +t.dataset.k;
  switch (a) {
  case 'sheet-close': closeSheet(); break;
  case 'goto-team': setTab('team'); break;
  case 'clear-opp': S.opp = [null, null, null, null, null, null]; S.scan = null; S.picks = []; $('#scan-msg').textContent = ''; $('#calib-box').innerHTML = ''; render(); break;
  case 'opp-pick': openSheet(`상대 ${k + 1}번 포켓몬`, monList(), id => { const prev = S.opp[k]; S.opp[k] = {id, p: 0, conf: prev && prev.conf != null ? 1 : null, alts: prev ? prev.alts : null}; render(); }); break;
  case 'opp-alt': S.opp[k] = Object.assign({}, S.opp[k], {id: t.dataset.id, p: 0, conf: 1}); render(); break;
  case 'confirm-scan': { const n = learnFromScan(); S.opp.forEach(o => { if (o) o.conf = null; }); $('#calib-box').innerHTML = ''; $('#scan-msg').textContent = `확정했어요. ${n}마리의 모습을 기억했어요.`; render(); break; }
  case 'recalib': if (S._lastImg) showCalib(S._lastImg); break;
  case 'calib-apply': { const reg = S._calib && S._calib.get(); if (reg) { R.calib = reg; saveR(); $('#calib-box').innerHTML = ''; handleImage.fromImg(S._calib.img); } break; }
  case 'calib-cancel': $('#calib-box').innerHTML = ''; break;
  case 'use-rec': { if (S.scan) learnFromScan(); S.picks = t.dataset.c.split(',').map(Number); S.b.my = +t.dataset.lead; S.b.myHP = 100; S.b.oppHP = 100; S.b.myB = {}; S.b.oppB = {}; setTab('battle'); break; }
  case 'mx': mxNote(+t.dataset.i, +t.dataset.j); break;
  case 'b-my': S.b.my = +t.dataset.i; S.b.myHP = 100; S.b.myB = {}; S.b.myStat = ''; render(); break;
  case 'b-opp': S.b.opp = +t.dataset.j; S.b.oppHP = 100; S.b.oppB = {}; S.b.oppStat = ''; render(); break;
  case 'opp-preset': S.opp[S.b.opp].p = +t.dataset.n; render(); break;
  case 'fx-reset': S.field = {weather: 'auto', terrain: 'auto', tr: false, crit: false, my: {}, opp: {}}; S.b.myB = {}; S.b.oppB = {}; S.b.myStat = ''; S.b.oppStat = ''; render(); break;
  case 'ed-mon': openSheet(`${k + 1}번 포켓몬`, monList(), id => editSlot(k, (mons) => { const p = presetSet(id, 0); mons[k] = {id, item: p.item, ability: p.ability, nature: p.nature, sp: p.sp, moves: p.moves}; })); break;
  case 'ed-del': editSlot(k, mons => { mons[k] = null; }); break;
  case 'ed-preset': editSlot(k, mons => { const p = presetSet(mons[k].id, +t.dataset.n); mons[k] = {id: mons[k].id, item: p.item, ability: p.ability, nature: p.nature, sp: p.sp, moves: p.moves}; }); break;
  case 'ed-item': openSheet('도구', itemList(), key => editSlot(k, mons => { mons[k].item = key || null; })); break;
  case 'ed-move': { const i = +t.dataset.i; openSheet(`기술 ${i + 1}`, [{key: '', ko: '비우기', en: 'none', rank: 1}].concat(moveList(S.teams[S.team].mons[k].id)), key => editSlot(k, mons => { const mv = mons[k].moves.slice(); if (key) mv[i] = key; else mv.splice(i, 1); mons[k].moves = mv.filter(Boolean).slice(0, 4); })); break; }
  case 'team-new': S.teams.push({name: '내 팀 ' + (S.teams.length + 1), mons: [null, null, null, null, null, null]}); S.team = S.teams.length - 1; render(); break;
  case 'team-rename': { const nm = ($('#team-name-in').value || '').trim().slice(0, 20); if (nm) { S.teams[S.team].name = nm; $('#team-name-in').value = ''; render(); toast('팀 이름을 바꿨어요'); } else { $('#team-name-in').focus(); toast('이름 칸에 새 이름을 적고 다시 눌러 주세요'); } break; }
  case 'team-del': if (S.teams.length > 1) { S.teams.splice(S.team, 1); S.team = 0; S.picks = []; render(); } else toast('팀이 하나뿐이라 지울 수 없어요'); break;
  case 'import': { const {out, miss} = importText($('#io').value); if (!out.length) { $('#io-msg').textContent = '읽을 수 있는 포켓몬이 없어요. ' + miss.join(', '); break; } const mons = [null, null, null, null, null, null]; out.forEach((s, i) => { mons[i] = s; }); S.teams[S.team].mons = mons; S.picks = []; $('#io-msg').textContent = `${out.length}마리를 넣었어요.${miss.length ? ' 못 읽은 것: ' + miss.join(', ') : ''}`; render(); break; }
  case 'export': $('#io').value = exportText(); $('#io-msg').textContent = '지금 팀을 텍스트로 적었어요.'; break;
  case 'copy-io': copy($('#io').value); break;
  case 'check-update': checkUpdate(); break;
  case 'dbg-copy': { let d = null; try { d = localStorage.getItem('champ-assist.debug.v1'); } catch (e) {} if (d) copy('배틀 어시스트 인식 기록\n' + d); else toast('아직 게임 화면을 읽은 기록이 없어요'); break; }
  case 'app-reload': if (APP) APP.reload(); break;
  case 'app-apk': if (APP) { try { APP.openUrl(JSON.parse(APP.info()).release); } catch (e) {} } break;
  case 'calib-reset': R.calib = null; saveR(); render(); toast('인식 영역을 자동으로 되돌렸어요'); break;
  case 'learn-export': { const box = $('#learn-io'); box.hidden = false; box.value = JSON.stringify({refs: R.refs, typeLab: R.typeLab}); copy(box.value); break; }
  case 'learn-import': { const box = $('#learn-io'); if (box.hidden || !box.value.trim()) { box.hidden = false; box.value = ''; toast('칸에 학습 데이터를 붙여넣고 한 번 더 눌러 주세요'); break; } try { const x = JSON.parse(box.value); Object.entries(x.refs || {}).forEach(([id, l]) => { if (BY[id]) R.refs[id] = (R.refs[id] || []).concat(l).slice(-4); }); Object.assign(R.typeLab, x.typeLab || {}); saveR(); box.hidden = true; render(); toast('학습 데이터를 합쳤어요'); } catch (er) { toast('형식이 맞지 않아요'); } break; }
  case 'learn-reset': R.refs = {}; R.typeLab = {}; saveR(); render(); toast('학습 내용을 지웠어요'); break;
  default: break;
  }
});
function copy(text) {
  if (APP && APP.copy) { APP.copy(text); toast('복사했어요'); return; }
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => toast('복사했어요'), () => toast('복사가 막혀 있어요. 칸의 글을 길게 눌러 복사해 주세요'));
  else toast('칸의 글을 길게 눌러 복사해 주세요');
}
document.addEventListener('change', e => {
  const t = e.target, a = t.dataset.act; if (!a) return;
  const k = +t.dataset.k, f = S.field;
  if (a === 'f-weather') f.weather = t.value;
  else if (a === 'f-terrain') f.terrain = t.value;
  else if (a === 'f-tr') f.tr = t.checked;
  else if (a === 'f-crit') f.crit = t.checked;
  else if (a === 'my-mega') S.b.myMega = t.checked;
  else if (/^s-(my|opp)-/.test(a)) { const [, side, key] = a.split('-'); f[side][key] = t.checked; }
  else if (/^boost-/.test(a)) { const [, side, key] = a.split('-'); (side === 'my' ? S.b.myB : S.b.oppB)[key] = +t.value; }
  else if (a === 'st-my') S.b.myStat = t.value;
  else if (a === 'st-opp') S.b.oppStat = t.value;
  else if (a === 'ed-ab') { S.teams[S.team].mons[k].ability = t.value; }
  else if (a === 'ed-nat') { S.teams[S.team].mons[k].nature = t.value; }
  else if (a === 'ed-sp') { const v = Math.max(0, Math.min(32, Math.round(+t.value || 0))); S.teams[S.team].mons[k].sp[+t.dataset.i] = v; }
  else if (a === 'team-sel') return;
  else return;
  if (S.tab === 'battle') { renderBattle(); save(); } else render();
});
document.addEventListener('input', e => {
  const t = e.target, a = t.dataset.act;
  if (a === 'my-hp' || a === 'opp-hp') {
    if (a === 'my-hp') S.b.myHP = +t.value; else S.b.oppHP = +t.value;
    t.nextElementSibling.textContent = t.value + '%';
    clearTimeout(t._tm); t._tm = setTimeout(() => { renderBattleLists(); save(); }, 60);
  }
  if (t.id === 'sheet-q') drawSheet(t.value);
});
function renderBattleLists() {
  // re-render without rebuilding the sliders the finger is on
  const keep = [$('[data-act=my-hp]'), $('[data-act=opp-hp]')].map(x => x && x.value);
  const sx = window.scrollY; renderBattle(); window.scrollTo(0, sx);
  void keep;
}
$('#team-sel').addEventListener('change', e => { S.team = +e.target.value; S.picks = []; render(); });
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') closeSheet(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); if (e.key === 'Enter' && e.target.id === 'sheet-q') { const first = $('#sheet-res button[data-key]'); if (first) first.click(); } });
$('#file').addEventListener('change', e => { const f = e.target.files && e.target.files[0]; if (f) handleImage(f); e.target.value = ''; });
const drop = $('#drop');
['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => { const f = [...(e.dataTransfer.files || [])].find(x => /^image\//.test(x.type)); if (f) handleImage(f); });
document.addEventListener('paste', e => {
  if (S.tab !== 'prev') return;
  const cd = e.clipboardData;
  const it = [...((cd && cd.items) || [])].find(x => /^image\//.test(x.type));
  const f = it ? it.getAsFile() : [...((cd && cd.files) || [])].find(x => /^image\//.test(x.type));
  if (e.target && e.target.id === 'paste') e.preventDefault();
  if (f) { e.preventDefault(); handleImage(f); }
  else if (e.target && e.target.id === 'paste') toast('붙여넣은 것에 이미지가 없어요');
});
document.addEventListener('input', e => { if (e.target && e.target.id === 'paste') e.target.textContent = "스크린샷을 '복사' 했다면 여기를 길게 눌러 붙여넣기"; });
handleImage.fromImg = function (img) {
  const res = Recog.analyze(img, {region: R.calib, learnedTypes: R.typeLab});
  const msg = $('#scan-msg');
  if (!res.ok) { msg.textContent = '지정한 영역에서도 카드를 못 찾았어요. 상대 6칸만 딱 맞게 다시 그려 주세요.'; showCalib(img); return; }
  const cands = candidates();
  S.scan = {cards: res.cards};
  res.cards.forEach((c, k) => { const top = Recog.rank(c, cands, R.refs, null); if (top.length) S.opp[k] = {id: top[0].id, p: 0, conf: top[0].p, alts: top.slice(0, 4).map(x => x.id)}; });
  msg.textContent = '지정한 영역으로 읽었어요. 이 영역은 다음에도 그대로 써요.';
  $('#calib-box').innerHTML = `<div class="row" style="margin-top:10px"><button type="button" class="btn blue" data-act="confirm-scan">이대로 확정</button></div>`;
  render();
};

/* ---------- updates ---------- */
async function checkUpdate(silent) {
  const msg = $('#upd-msg');
  if (APP) {
    if (silent) return;
    if (msg) msg.textContent = '확인하는 중이에요';
    window.__appUpdate = m => {
      const box = $('#upd-msg'); if (!box) return;
      box.innerHTML = esc(m) + (/업데이트했어요/.test(m) ? ' <button type="button" class="btn small blue" data-act="app-reload">지금 새로고침</button>' : '');
    };
    APP.checkUpdate();
    return;
  }
  try {
    const r = await fetch('version.json', {cache: 'no-store'});
    const v = await r.json();
    if (v.version && v.version !== DATA.meta.version) {
      if (msg) msg.innerHTML = `새 데이터가 있어요 (${esc(v.reg)} · ${esc(v.built)}). <button type="button" class="btn small blue" onclick="location.reload()">새로고침</button>`;
      if (silent) toast('새 데이터가 있어요. 정보 탭에서 새로고침해 주세요');
    } else if (msg && !silent) msg.textContent = `지금이 최신이에요 (${DATA.meta.built} 빌드).`;
  } catch (e) { if (msg && !silent) msg.textContent = '확인하지 못했어요. 인터넷 연결을 확인해 주세요.'; }
}

/* ---------- boot ---------- */
/* vendor/calc.js is the newest engine built by the GitHub workflow. Where it is
   missing (the claude.ai preview), the published npm release is loaded instead. */
function loadScript(src, sri) {
  return new Promise((res, rej) => {
    const el = document.createElement('script');
    el.src = src; if (sri) { el.integrity = sri; el.crossOrigin = 'anonymous'; }
    el.onload = res; el.onerror = () => rej(new Error(src));
    document.body.appendChild(el);
  });
}
async function loadCdnEngine() {
  const base = 'https://cdn.jsdelivr.net/npm/@smogon/calc@0.12.0/dist/';
  await loadScript(base + 'data/production.min.js', 'sha384-v0JhxpBOR5ODWMRw3AIJQJh9Ei9xD3XlpI04z+Wepm+KROkoZWZioIOc945Y/7w0');
  await loadScript(base + 'production.min.js', 'sha384-Di7AOJJICz/QnPeCJ7Qef9WsJSL/RLDYVsPIcIRpvuF1Zusx13/rtoJ0Ac8VnfwN');
}
async function fetchData() {
  const res = await fetch('data.json', {cache: 'no-cache'});
  if (!res.ok) throw new Error('data.json ' + res.status);
  const total = +res.headers.get('content-length') || 0;
  if (!res.body || !res.body.getReader) return res.json();
  const rd = res.body.getReader(), parts = []; let got = 0;
  for (;;) {
    const {done, value} = await rd.read(); if (done) break;
    parts.push(value); got += value.length;
    const p = $('#boot-p'); if (p) p.value = total ? Math.min(99, got / total * 100) : Math.min(95, 5 + got / 5000);
  }
  const all = new Uint8Array(got); let o = 0; parts.forEach(pt => { all.set(pt, o); o += pt.length; });
  return JSON.parse(new TextDecoder().decode(all));
}
(async function boot() {
  try {
    DATA = await fetchData(); D = DATA.dict;
    DATA.mons.forEach(m => { BY[m.id] = m; KO_MON[m.id] = m.ko; });
    IDX = {moves: {}, items: {}, abilities: {}, natures: {}};
    ['moves', 'items', 'abilities', 'natures'].forEach(k => D[k].forEach((r, i) => { IDX[k][r[0]] = i; }));
    if (!window.calc) { try { await loadScript('vendor/calc.js'); } catch (e) { await loadCdnEngine(); } }
    if (!window.calc) await loadCdnEngine();
    if (!window.calc) throw new Error('계산 엔진을 불러오지 못했어요');
    Eng.init(window.calc, DATA);
    load();
    S.teams.forEach(t => { t.mons = t.mons.map(x => (x && BY[x.id]) ? x : null); });
    S.opp = S.opp.map(x => (x && BY[x.id]) ? x : null);
    $('#reg').textContent = `레귤레이션 ${DATA.meta.reg} · ${DATA.meta.built}`;
    $('#boot').remove();
    if (!S.teams[S.team]) S.team = 0;
    if (!S.teams[S.team].mons.some(Boolean)) S.tab = 'team';
    if (TABS.includes(location.hash.slice(1))) S.tab = location.hash.slice(1);
    window.addEventListener('hashchange', () => { const t = location.hash.slice(1); if (TABS.includes(t)) setTab(t); });
    render();
    if ('serviceWorker' in navigator && /github\.io$/.test(location.hostname)) navigator.serviceWorker.register('sw.js').catch(() => {});
    if (!APP) setTimeout(() => checkUpdate(true), 4000);
  } catch (e) {
    const b = $('#boot'); if (b) b.innerHTML = `<p>불러오지 못했어요: ${esc(e.message)}</p><button type="button" class="btn" onclick="location.reload()">다시 시도</button>`;
  }
})();
}
