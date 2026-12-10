/* Champions battle assist: Android overlay panel.
   The Android side sends OCR'd frames (Assist.onFrame) about once a second while
   Pokémon Champions is in front; this file turns them into the panel and the HUD. */
{
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const SL = ['H', 'A', 'B', 'C', 'D', 'S'];
const KEY = 'champ-assist.overlay.v1', TEAMKEY = 'champ-assist.v1', RKEY = 'champ-assist.recog.v1', DKEY = 'champ-assist.debug.v1';
const CHO = ['ㄱ', 'ㄴ', 'ㄷ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅅ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const CHO_ALL = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'];
const fmtN = n => Math.round(n).toLocaleString('ko-KR');

/* Bridge to the Android app; a stand-in when opened in a normal browser for testing. */
const B = window.AndroidBridge || {
  requestFrame() { if (window.__testImage) setTimeout(() => Assist.onImage(window.__testImage), 10); },
  setMode(m) { (window.__modes = window.__modes || []).push(m); },
  hud(json) { window.__hud = JSON.parse(json); if (window.__hudRender) { const rects = window.__hudRender(window.__hud); if (rects) Assist.onHudRects(rects); } },
  openApp() {}, toast(m) { window.__toast = m; }, moveBy() {},
};

let CORE = null, SCR = null, DATA = null;
const S = {
  mode: 'bubble', side: 'right', fmt: 's', phase: 'idle', alive: false,
  opp: [null, null, null, null, null, null],   // {id, p (preset), conf, alts}
  act: {my: null, opp: null}, hp: {my: 100, opp: 100}, myMega: true,
  rev: {}, megaOpp: {}, open: null, pred: null, rec: null,
  banners: [], lastPreviewScan: 0, previewSeenAt: 0, lastFrame: null,
};
let R = {calib: null, refs: {}, typeLab: {}};

function load() {
  try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s) ['side', 'fmt', 'opp', 'act', 'hp', 'myMega', 'rev', 'megaOpp', 'phase'].forEach(k => { if (s[k] !== undefined) S[k] = s[k]; }); } catch (e) {}
  try { const r = JSON.parse(localStorage.getItem(RKEY) || 'null'); if (r) R = Object.assign(R, r); } catch (e) {}
}
let saveT = 0;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify({side: S.side, fmt: S.fmt, opp: S.opp, act: S.act, hp: S.hp, myMega: S.myMega, rev: S.rev, megaOpp: S.megaOpp, phase: S.phase})); } catch (e) {}
  }, 200);
}
function saveR() { try { localStorage.setItem(RKEY, JSON.stringify(R)); } catch (e) {} }
/* the team registered in the app's "내 팀" screen (same storage) */
function myTeam() {
  try {
    const s = JSON.parse(localStorage.getItem(TEAMKEY) || 'null');
    if (s && s.teams && s.teams[s.team || 0]) { if (s.fmt) S.fmt = s.fmt; return s.teams[s.team || 0].mons.map(t => (t && CORE.BY[t.id]) ? t : null); }
  } catch (e) {}
  return [null, null, null, null, null, null];
}
const myIds = () => myTeam().map(t => t ? t.id : null);
const oppIds = () => S.opp.map(o => o ? o.id : null);

/* ---------- sets ---------- */
function mySetAt(i) {
  const t = myTeam()[i]; if (!t) return null;
  const s = CORE.teamSet(t, S.myMega);
  if (S.act.my === i) s.hp = S.hp.my;
  return s;
}
function oppSetAt(j) {
  const o = S.opp[j]; if (!o) return null;
  const u = CORE.usageOf(CORE.BY[o.id], S.fmt);
  let p = o.p || 0;
  if (S.megaOpp[j] && u) { const k = u.ps.findIndex(x => x.f > 0); if (k >= 0) p = k; }
  const s = CORE.presetSet(o.id, p, S.fmt);
  s.__moves = CORE.likelyMoves(o.id, p, S.fmt, S.rev[j]).filter(x => !x.status).slice(0, 6).map(x => x.en);
  if (S.act.opp === j) s.hp = S.hp.opp;
  return s;
}
function field(my, op) { return CORE.fieldFor({weather: 'auto', terrain: 'auto', doubles: S.fmt === 'd'}, my, op); }
function koTone(r, mine) {
  if (!r || r.err) return null;
  if (!r.max) return 0;
  if (r.ko.n === 1 && r.ko.chance >= 0.999) return mine ? 1 : 0;
  if (r.ko.n === 1 || (r.ko.n === 2 && r.ko.chance >= 0.999)) return 2;
  return null;
}

/* ---------- predictions at team preview ---------- */
function predict() {
  CORE.clearCache();
  const mine = [0, 1, 2, 3, 4, 5].map(i => mySetAt(i));
  const opps = [0, 1, 2, 3, 4, 5].map(j => oppSetAt(j));
  if (!opps.some(Boolean)) { S.pred = null; S.rec = null; return; }
  const k = S.fmt === 'd' ? 4 : 3;
  const M = CORE.matrix(mine, opps, {weather: 'auto', terrain: 'auto', doubles: S.fmt === 'd'});
  S.pred = CORE.predictPicks(M, oppIds(), k, S.fmt);
  S.rec = mine.some(Boolean) ? CORE.recommend(M, k) : [];
}

/* ---------- recognition of the team preview screenshot ---------- */
function scanPreview() {
  S.lastPreviewScan = Date.now();
  B.requestFrame();
}
window.Assist = window.Assist || {};
Assist.onImage = function (dataUrl) {
  const img = new Image();
  img.onload = () => {
    const res = Recog.analyze(img, {region: R.calib, learnedTypes: R.typeLab});
    if (!res.ok) { S.scanMsg = '상대 카드 6장을 못 찾았어요. 칸을 눌러 직접 골라 주세요.'; render(); return; }
    const cands = CORE.candidates(S.fmt);
    S.scanCards = res.cards;
    res.cards.forEach((c, k) => {
      const top = Recog.rank(c, cands, R.refs, null);
      if (top.length) S.opp[k] = {id: top[0].id, p: 0, conf: top[0].p, alts: top.slice(0, 5).map(x => x.id)};
    });
    S.scanMsg = '';
    predict();
    pushHud(); render(); save();
  };
  img.src = dataUrl;
};
/* remember what each confirmed slot looked like, so the next scan is sure of it */
function learn() {
  if (!S.scanCards) return;
  S.scanCards.forEach((c, k) => {
    const o = S.opp[k]; if (!o || !c.feat) return;
    const list = R.refs[o.id] || (R.refs[o.id] = []);
    list.push(c.feat); while (list.length > 4) list.shift();
    const types = CORE.BY[o.id].t;
    if (c.types.length === types.length) {
      const swap = c.types.length === 2 && c.types[0].t === types[1] && c.types[1].t === types[0];
      c.types.forEach((ic, i) => {
        const t = types[swap ? 1 - i : i]; if (!t || !ic.lab) return;
        const prev = R.typeLab[t];
        R.typeLab[t] = prev ? prev.map((v, z) => Math.round((v * 0.7 + ic.lab[z] * 0.3) * 10) / 10) : ic.lab.slice();
      });
    }
  });
  saveR();
  S.scanCards = null;
}

/* ---------- frames from the phone ---------- */
const seenEvents = new Map();
/* Screenshots include our own HUD and panel. Their text must not be read back as game text,
   so every line inside the panel or anything the HUD drew in the last 3 seconds is dropped. */
const hudHist = [];
Assist.onHudRects = function (rects) {
  hudHist.push({t: Date.now(), rects: Array.isArray(rects) ? rects : []});
  while (hudHist.length > 16) hudHist.shift();
};
function ownText(b, fr) {
  const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
  const inside = r => Array.isArray(r) && cx >= r[0] - 6 && cx <= r[2] + 6 && cy >= r[1] - 6 && cy <= r[3] + 6;
  if (inside(fr.ov)) return true;
  const now = Date.now();
  for (let i = hudHist.length - 1; i >= 0; i--) {
    const h = hudHist[i];
    if (i < hudHist.length - 1 && now - h.t > 3000) break;
    if (h.rects.some(inside)) return true;
  }
  return false;
}
Assist.tapBubble = function () { setMode('panel'); };
/* The last 30 different screens as read by OCR, with what screen.js made of them. The app's
   info tab can copy this, so wrong readings of the real game can be fixed in screen.js. */
let DBG = {frames: []}, dbgT = 0, dbgSig = '';
try { DBG = JSON.parse(localStorage.getItem(DKEY) || 'null') || DBG; } catch (e) {}
function logFrame(fr, r) {
  const sig = fr.lines.map(l => l.t).join('|');
  if (sig === dbgSig) return;
  dbgSig = sig;
  DBG.frames.push({ts: fr.ts || Date.now(), w: fr.w, h: fr.h, ph: S.phase,
    lines: fr.lines.map(l => [l.t].concat(l.b)),
    got: {pv: r.preview, menu: r.moveMenu.map(m => m.en), my: r.my ? r.my.i : null, opp: r.opp ? r.opp.i : null,
      myHP: r.myHP ? r.myHP.pct : null, oppHP: r.oppHP, ev: r.events.map(e => e.key)}});
  while (DBG.frames.length > 30) DBG.frames.shift();
  DBG.my = myIds(); DBG.opp = oppIds(); DBG.data = DATA && DATA.meta ? DATA.meta.version : '';
  clearTimeout(dbgT);
  dbgT = setTimeout(() => { try { localStorage.setItem(DKEY, JSON.stringify(DBG)); } catch (e) {} }, 1500);
}
Assist.onFrame = function (fr) {
  if (!CORE) return;
  if (typeof fr === 'string') { try { fr = JSON.parse(fr); } catch (e) { return; } }
  fr.lines = (fr.lines || []).filter(ln => ln && Array.isArray(ln.b) && !ownText(ln.b, fr));
  S.lastFrame = fr; S.alive = true;
  const ctx = {my: myIds(), opp: oppIds(), myMoves: S.act.my != null && myTeam()[S.act.my] ? myTeam()[S.act.my].moves : []};
  const r = SCR.parse(fr, ctx);
  const now = Date.now();
  logFrame(fr, r);
  if (r.preview) {
    if (S.phase !== 'preview') { newBattle(); S.phase = 'preview'; S.previewSeenAt = now; }
    if (now - S.lastPreviewScan > 15000 || !S.opp.some(Boolean)) scanPreview();
  } else if (r.my || r.opp || r.moveMenu.length >= 2 || r.events.length) {
    if (S.phase !== 'battle') { if (S.scanCards) learn(); S.phase = 'battle'; }
  }
  if (r.opp && r.opp.i !== S.act.opp) { S.act.opp = r.opp.i; S.hp.opp = 100; appearBanner(r.opp.i); }
  if (r.my && r.my.i !== S.act.my) { S.act.my = r.my.i; S.hp.my = 100; }
  if (r.myHP) S.hp.my = r.myHP.pct;
  if (r.oppHP != null) S.hp.opp = r.oppHP;
  r.events.forEach(ev => {
    const last = seenEvents.get(ev.key);
    if (last && now - last < 8000) return;
    seenEvents.set(ev.key, now);
    if (ev.kind === 'send' && ev.i !== S.act.opp) { S.act.opp = ev.i; S.hp.opp = 100; appearBanner(ev.i); }
    if (ev.kind === 'mega' && ev.side === 'opp') { S.megaOpp[ev.i] = true; }
    if (ev.kind === 'mega' && ev.side === 'my') { S.myMega = true; }
    if (ev.kind === 'move' && ev.side === 'opp') {
      const list = S.rev[ev.i] || (S.rev[ev.i] = []);
      if (!list.includes(ev.move)) list.push(ev.move);
      S.act.opp = ev.i;
      moveBanner('opp', ev.i, ev.move);
    }
    if (ev.kind === 'move' && ev.side === 'my') { S.act.my = ev.i; moveBanner('my', ev.i, ev.move); }
  });
  S.moveMenu = r.moveMenu;
  pushHud(); renderSoon(); save();
};
Assist.onStatus = function (st) {
  if (typeof st === 'string') { try { st = JSON.parse(st); } catch (e) { return; } }
  S.alive = !!st.fg;
  S.statusMsg = st.err === 'secure' ? '게임이 화면 캡처를 막고 있어서 자동 인식을 못 해요. 칸을 눌러 직접 골라 주세요.' :
    st.err === 'nocap' ? '화면을 읽지 못했어요. 접근성 설정에서 이 앱이 켜져 있는지 확인해 주세요.' : '';
  renderSoon();
};
function newBattle() {
  S.opp = [null, null, null, null, null, null]; S.rev = {}; S.megaOpp = {};
  S.act = {my: null, opp: null}; S.hp = {my: 100, opp: 100}; S.myMega = true; S.banners = []; S.pred = null; S.rec = null;
  seenEvents.clear();
}

/* ---------- HUD (the layer over the game; never takes touches) ---------- */
function banner(lines, mine, ms) { S.banners = S.banners.filter(b => b.mine !== mine); S.banners.push({lines, mine, until: Date.now() + (ms || 6500)}); }
function appearBanner(j) {
  const o = S.opp[j]; if (!o) return;
  const m = CORE.BY[o.id];
  const mv = CORE.likelyMoves(o.id, o.p || 0, S.fmt, S.rev[j]).filter(x => x.pct != null).slice(0, 4);
  const it = CORE.topItems(o.id, S.fmt, 3);
  banner([
    ['상대 ' + m.ko, '등장'],
    ['주요 기술', mv.map(x => CORE.ko.move(x.en) + ' ' + Math.round(x.pct) + '%').join(' · ') || '정보 없음'],
    ['도구', it.map(x => x.ko + ' ' + Math.round(x.pct) + '%').join(' · ') || '정보 없음'],
  ], false, 8000);
}
function moveBanner(side, i, move) {
  CORE.clearCache();
  if (side === 'my') {
    const my = mySetAt(i), op = S.act.opp != null ? oppSetAt(S.act.opp) : null;
    const k = Eng.power(my, move, op ? field(my, op) : {});
    const lines = [['내 ' + CORE.formKo(my), CORE.ko.move(move)]];
    if (op) {
      const r = CORE.dmg(my, op, move, true, field(my, op));
      if (r && !r.err && r.max) {
        lines.push(['난수', `${r.min}~${r.max} (${r.p1}~${r.p2}%) · ${r.ko.text}`]);
        const key = k && !k.err ? k.key : 'atk', di = key === 'spa' ? 4 : 2;
        lines.push(['실수치', `${SL[key === 'spa' ? 3 : key === 'def' ? 2 : 1]}${r.atkStats[key === 'spa' ? 3 : key === 'def' ? 2 : 1]} → ${SL[di]}${r.defStats[di]} · H${r.defStats[0]}`]);
      }
    }
    if (k && !k.err) lines.push(['결정력', fmtN(k.val)]);
    banner(lines, true, 7000);
  } else {
    const op = oppSetAt(i), my = S.act.my != null ? mySetAt(S.act.my) : null;
    const lines = [['상대 ' + CORE.formKo(op), CORE.ko.move(move)]];
    if (my) {
      const r = CORE.dmg(op, my, move, false, field(my, op));
      if (r && !r.err && r.max) lines.push(['내 ' + CORE.formKo(my) + '에게', `${r.p1}~${r.p2}% · ${r.ko.text}`]);
    }
    banner(lines, false, 7000);
  }
}
function pushHud() {
  const items = [], fr = S.lastFrame, now = Date.now();
  S.banners = S.banners.filter(b => b.until > now);
  const W = fr ? fr.w : 2400, H = fr ? fr.h : 1080;
  // damage next to each move button while the move menu is open
  if (S.moveMenu && S.moveMenu.length && S.act.my != null) {
    CORE.clearCache();
    const my = mySetAt(S.act.my), op = S.act.opp != null ? oppSetAt(S.act.opp) : null;
    S.moveMenu.forEach(mm => {
      const b = mm.b, right = b[2] > W * 0.72;
      const x = right ? b[0] - 10 : b[2] + 10, y = (b[1] + b[3]) / 2;
      if (op) {
        const r = CORE.dmg(my, op, mm.en, true, field(my, op));
        if (!r || r.err) return;
        const t = r.max ? `${r.p1}~${r.p2}%` : '효과 없음';
        items.push({k: 'label', x, y, ax: right ? 'r' : 'l', text: t, sub: r.max ? r.ko.text : '', tone: koTone(r, true)});
      } else {
        const k = Eng.power(my, mm.en, {});
        if (k && !k.err) items.push({k: 'label', x, y, ax: right ? 'r' : 'l', text: '결정력 ' + fmtN(k.val)});
      }
    });
  }
  // predicted picks during team preview
  if (S.phase === 'preview' && S.pred) {
    const order = Object.keys(S.pred.pick).map(Number).sort((a, b) => S.pred.pick[b] - S.pred.pick[a]);
    const lines = [['상대 예상 선출', order.slice(0, S.fmt === 'd' ? 4 : 3).map(j => CORE.BY[S.opp[j].id].ko + ' ' + Math.round(S.pred.pick[j] * 100) + '%').join(' · ')]];
    const lead = order.slice().sort((a, b) => S.pred.lead[b] - S.pred.lead[a])[0];
    lines.push(['예상 선봉', CORE.BY[S.opp[lead].id].ko + ' ' + Math.round(S.pred.lead[lead] * 100) + '%']);
    if (S.rec && S.rec[0]) {
      const team = myTeam(), r = S.rec[0];
      lines.push(['내 추천', [r.lead].concat(r.c.filter(i => i !== r.lead)).map((i, n) => (n ? '' : '선봉 ') + CORE.BY[team[i].id].ko).join(' · ')]);
    }
    items.push({k: 'card', x: W * 0.32, y: H * 0.04, lines});
  }
  S.banners.forEach((b, n) => items.push({k: 'banner', y: H * (0.03 + n * 0.16), lines: b.lines, mine: b.mine}));
  B.hud(JSON.stringify(items));
}

/* ---------- panel ---------- */
let renderT = 0;
function renderSoon() { clearTimeout(renderT); renderT = setTimeout(render, 120); }
function setMode(m) {
  S.mode = m;
  document.body.classList.toggle('bubble', m === 'bubble');
  B.setMode(m === 'panel' ? 'panel-' + S.side : 'bubble');
  if (m === 'panel') render();
}
function moveRow(my, op, en, mine, pct, rev) {
  const f = field(mine ? my : op, mine ? op : my);
  const att = mine ? my : op, def = mine ? op : my;
  const r = CORE.dmg(att, def, en, mine, f);
  const row = Eng.moveRow(en);
  if (!r || r.err) return '';
  const tone = koTone(r, mine), cls = tone === 1 ? 'k1' : tone === 2 ? 'k2' : (tone === 0 && !mine && r.max) ? 'kb' : 'k3';
  const k = Eng.power(att, en, f);
  const id = (mine ? 'm-' : 'o-') + en;
  const open = S.open === id;
  const statIdx = k && !k.err ? (k.key === 'spa' ? 3 : k.key === 'def' ? 2 : 1) : (row && row[3] === 'S' ? 3 : 1);
  const defIdx = row && row[3] === 'S' ? 4 : 2;
  const det = open ? `<div class="det">
      난수 16개: <b class="num">${r.rolls.join(' ')}</b><br>
      범위 <b class="num">${r.min}~${r.max}</b> / HP ${r.cur} (${r.p1}~${r.p2}%) · ${esc(r.ko.text)}<br>
      ${k && !k.err ? `결정력 <b class="num">${fmtN(k.val)}</b> = ${esc(k.formula)}<br>` : ''}
      ${mine ? '내' : '상대'} 실수치 <b class="num">${r.atkStats.map((v, i) => SL[i] + v).join(' ')}</b><br>
      ${mine ? '상대' : '내'} 실수치 <b class="num">${r.defStats.map((v, i) => SL[i] + v).join(' ')}</b> · 내구 ${defIdx === 2 ? '물리' : '특수'} <b class="num">${fmtN(r.defStats[0] * r.defStats[defIdx] / 0.411)}</b>
    </div>` : '';
  return `<div class="mv${open ? ' open' : ''}" data-act="mv" data-id="${esc(id)}">
    <span class="n">${esc(CORE.ko.move(en))}<small>${esc(CORE.ko.type(r.type))}${pct != null ? ' · ' + Math.round(pct) + '%' : ''}${rev ? ' · 사용 확인' : ''}${r.prio > 0 ? ' · 선공' : ''}</small></span>
    <span class="p num">${r.max ? r.p1 + '~' + r.p2 + '%' : '효과 없음'}<em class="${cls}">${esc(r.max ? r.ko.text : '')}</em></span>
    <span class="bar" style="--c:${mine ? 'var(--mine)' : 'var(--opp)'}"><i style="width:${Math.min(100, r.p2)}%"></i><b style="width:${Math.min(100, r.p1)}%"></b></span>
    ${det}</div>`;
}
function render() {
  if (!CORE) return;
  $('#bubble').classList.toggle('alive', S.alive);
  const ph = $('#ph');
  ph.textContent = S.phase === 'preview' ? '선출' : S.phase === 'battle' ? '배틀' : '대기';
  ph.className = 'ph ' + S.phase;
  if (S.mode !== 'panel') return;
  CORE.clearCache();
  const team = myTeam(), hasTeam = team.some(Boolean);
  const my = S.act.my != null ? mySetAt(S.act.my) : null, op = S.act.opp != null ? oppSetAt(S.act.opp) : null;
  $('#vs').textContent = my && op ? `${CORE.formKo(my)} 대 ${CORE.formKo(op)}` : '';
  let h = '';
  if (S.statusMsg) h += `<p class="hint" style="color:var(--warn)">${esc(S.statusMsg)}</p>`;
  if (!hasTeam) h += `<div class="sec"><h3><b>내 팀이 비어 있어요</b></h3><p class="hint">'팀' 버튼으로 앱을 열어 팀을 등록하면 선출 예측과 대미지가 나와요.</p></div>`;
  // active pickers
  const myList = [0, 1, 2, 3, 4, 5].filter(i => team[i]);
  const opList = [0, 1, 2, 3, 4, 5].filter(j => S.opp[j]);
  h += `<div class="sec"><h3>지금 나와 있는 포켓몬 <span class="hint" style="margin:0">자동으로 바뀌고, 눌러서 고칠 수 있어요</span></h3>
    <div class="chips">${myList.map(i => `<button type="button" class="chip m${S.act.my === i ? ' on' : ''}" data-act="am" data-i="${i}">${esc(CORE.BY[team[i].id].ko)}</button>`).join('')}</div>
    <div class="chips" style="margin-top:5px">${opList.map(j => `<button type="button" class="chip o${S.act.opp === j ? ' on' : ''}" data-act="ao" data-j="${j}">${esc(CORE.BY[S.opp[j].id].ko)}</button>`).join('') || '<span class="hint">상대 팀이 아직 없어요</span>'}</div></div>`;
  if (my && op) {
    const f = field(my, op);
    const sMy = Eng.speed(my, f.my, f), sOp = Eng.speed(op, f.opp, f), t = Eng.speedTiers(op.id, op.f);
    const scarf = op.item === 'Choice Scarf' ? 1.5 : 1;
    let v, c;
    if (sMy > Math.floor(t.max * 1.5)) { v = '어떤 배분·스카프라도 내가 먼저'; c = 'good'; }
    else if (sMy > Math.floor(t.max * scarf)) { v = '스카프만 아니면 내가 먼저'; c = 'good'; }
    else if (sMy === sOp) { v = '가정한 배분이면 동속'; c = 'warn'; }
    else if (sMy > sOp) { v = '가정한 배분이면 먼저, 최속이면 역전'; c = 'warn'; }
    else { v = '가정한 배분이면 상대가 먼저'; c = 'bad'; }
    h += `<div class="sec speed"><h3>스피드 <b class="num">${sMy} 대 ${sOp}</b></h3><b class="${c}">${v}</b><p class="hint num">상대 최속 ${t.max} · 준속 ${t.neutral} · 무투자 ${t.zero} · 스카프 최속 ${Math.floor(t.max * 1.5)}${f.weather ? ' · 날씨 ' + esc({Sun: '쾌청', Rain: '비', Sand: '모래바람', Snow: '설경'}[f.weather]) : ''}</p></div>`;
    const myMoves = (team[S.act.my].moves || []).filter(en => { const r = Eng.moveRow(en); return r && r[3] !== 'X'; });
    const canMega = CORE.megaIndexForItem(CORE.BY[my.id], team[S.act.my].item) > 0;
    h += `<div class="sec"><h3><b>내 ${esc(CORE.formKo(my))}</b> → 상대 ${esc(CORE.formKo(op))} <span class="hint" style="margin:0">기술을 누르면 난수·결정력·실수치</span></h3>
      ${canMega ? `<div class="row"><button type="button" class="chip${S.myMega ? ' on m' : ''}" data-act="mega">메가진화 ${S.myMega ? '후' : '전'}</button></div>` : ''}
      ${myMoves.map(en => moveRow(my, op, en, true)).join('') || '<p class="hint">공격 기술이 없어요</p>'}
      <div class="hp"><span>상대 HP</span><input type="range" min="1" max="100" value="${S.hp.opp}" data-act="hpo"><span class="num">${S.hp.opp}%</span></div></div>`;
    const j = S.act.opp, o = S.opp[j], u = CORE.usageOf(CORE.BY[o.id], S.fmt);
    const lm = CORE.likelyMoves(o.id, o.p || 0, S.fmt, S.rev[j]).filter(x => !x.status).slice(0, 6);
    const it = CORE.topItems(o.id, S.fmt, 5);
    h += `<div class="sec"><h3><b>상대 ${esc(CORE.formKo(op))}</b> → 내 ${esc(CORE.formKo(my))}${op.est ? ' <span class="k2">세트 추정</span>' : ''}</h3>
      ${u && u.ps.length > 1 ? `<div class="chips" style="margin-bottom:4px">${u.ps.map((p, n) => `<button type="button" class="chip${(o.p || 0) === n ? ' on o' : ''}" data-act="preset" data-n="${n}">${esc(p.f ? CORE.BY[o.id].mg[p.f - 1].ko : (p.i != null ? CORE.D.items[p.i][1] : '세트 ' + (n + 1)))}${p.p ? ' ' + Math.round(p.p) + '%' : ''}</button>`).join('')}</div>` : ''}
      ${lm.map(x => moveRow(my, op, x.en, false, x.pct, x.rev)).join('')}
      <p class="items"><b>도구</b> ${it.map(x => `<span>${esc(x.ko)} ${Math.round(x.pct)}%</span>`).join('') || '정보 없음'}</p>
      <div class="hp"><span>내 HP</span><input type="range" min="1" max="100" value="${S.hp.my}" data-act="hpm"><span class="num">${S.hp.my}%</span></div></div>`;
  }
  // opponent six with predicted picks
  if (opList.length || S.phase === 'preview') {
    const P = S.pred;
    h += `<div class="sec"><h3><b>상대 6마리</b> 예상 선출·선봉 <span class="hint" style="margin:0">이름을 누르면 바꿀 수 있어요</span></h3>${S.scanMsg ? `<p class="hint" style="color:var(--warn)">${esc(S.scanMsg)}</p>` : ''}
      <div class="pk">${[0, 1, 2, 3, 4, 5].map(j => {
        const x = S.opp[j];
        if (!x) return `<button type="button" data-act="slot" data-j="${j}">+ ${j + 1}번</button><span></span><span></span><span></span>`;
        const pp = P && P.pick[j] != null ? P.pick[j] : 0, ld = P && P.lead[j] != null ? P.lead[j] : 0;
        return `<button type="button" data-act="slot" data-j="${j}" class="${x.conf != null && x.conf < 0.6 ? 'low' : ''}">${esc(CORE.BY[x.id].ko)}</button>
          <span class="bar"><b style="width:${Math.round(pp * 100)}%"></b></span><span class="num">선출 ${Math.round(pp * 100)}%</span><span class="num">선봉 ${Math.round(ld * 100)}%</span>`;
      }).join('')}</div>
      ${S.scanCards ? '<div class="row" style="margin-top:6px"><button type="button" class="chip on m" data-act="confirm">인식 결과 맞음</button><button type="button" class="chip" data-act="rescan">다시 읽기</button></div>' : ''}
      ${S.rec && S.rec.length ? `<p class="hint">내 추천: ${S.rec.slice(0, 2).map((r, n) => `${n + 1}안 ` + [r.lead].concat(r.c.filter(i => i !== r.lead)).map((i, z) => (z ? '' : '선봉 ') + esc(CORE.BY[team[i].id].ko)).join(' · ')).join(' / ')}</p>` : ''}
      <p class="hint">예측은 1:1 맞대면 계산과 사용률로 낸 추정이에요.</p></div>`;
  }
  const lf = S.lastFrame, age = lf && lf.ts ? Math.max(0, Math.round((Date.now() - lf.ts) / 1000)) : null;
  h += `<p class="hint">데이터 ${esc(DATA.meta.reg)} · ${esc(DATA.meta.built)} · ${S.fmt === 'd' ? '더블' : '싱글'}${lf ? ` · 화면 글자 ${lf.lines.length}줄${age != null ? ` (${age}초 전)` : ''}` : ' · 아직 화면을 못 읽었어요'}</p>`;
  $('#body').innerHTML = h;
}

/* ---------- picker (choose a Pokémon without a keyboard) ---------- */
let pickJ = -1, pickCho = '';
function chosung(s) { let o = ''; for (const ch of s) { const c = ch.charCodeAt(0); o += (c >= 0xAC00 && c <= 0xD7A3) ? CHO_ALL[Math.floor((c - 0xAC00) / 588)] : ch; } return o; }
function openPicker(j) {
  pickJ = j; pickCho = '';
  $('#pk-title').textContent = `상대 ${j + 1}번 포켓몬`;
  $('#pk-cho').innerHTML = CHO.map(c => `<button type="button" data-act="cho" data-c="${c}">${c}</button>`).join('');
  drawPicker(); $('#picker').classList.add('on');
}
function drawPicker() {
  $$('#pk-cho button').forEach(b => b.classList.toggle('on', b.dataset.c === pickCho));
  const o = S.opp[pickJ];
  let list;
  if (!pickCho) list = ((o && o.alts) || []).concat(CORE.data.mons.slice().sort((a, b) => ((a[S.fmt] && a[S.fmt].rank) || 999) - ((b[S.fmt] && b[S.fmt].rank) || 999)).slice(0, 30).map(m => m.id));
  else {
    const map = {'ㄲ': 'ㄱ', 'ㄸ': 'ㄷ', 'ㅃ': 'ㅂ', 'ㅆ': 'ㅅ', 'ㅉ': 'ㅈ'};
    list = CORE.data.mons.filter(m => { const c = chosung(m.ko)[0]; return (map[c] || c) === pickCho; }).map(m => m.id);
  }
  list = [...new Set(list)];
  $('#pk-list').innerHTML = list.map(id => `<button type="button" data-act="pick" data-id="${id}">${esc(CORE.BY[id].ko)}</button>`).join('');
}
const $$ = s => Array.from(document.querySelectorAll(s));

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const t = e.target.closest('[data-act]'); if (!t) return;
  const a = t.dataset.act;
  if (a === 'fold') return setMode('bubble');
  if (a === 'side') { S.side = S.side === 'right' ? 'left' : 'right'; save(); return setMode('panel'); }
  if (a === 'team') return B.openApp('team');
  if (a === 'am') { S.act.my = +t.dataset.i; S.hp.my = 100; }
  else if (a === 'ao') { S.act.opp = +t.dataset.j; S.hp.opp = 100; }
  else if (a === 'mega') S.myMega = !S.myMega;
  else if (a === 'preset') S.opp[S.act.opp].p = +t.dataset.n;
  else if (a === 'mv') S.open = S.open === t.dataset.id ? null : t.dataset.id;
  else if (a === 'slot') return openPicker(+t.dataset.j);
  else if (a === 'confirm') { learn(); S.opp.forEach(o => { if (o) o.conf = null; }); B.toast('기억했어요. 다음 인식부터 더 정확해져요'); }
  else if (a === 'rescan') { scanPreview(); return; }
  else if (a === 'pk-close') { $('#picker').classList.remove('on'); return; }
  else if (a === 'cho') { pickCho = pickCho === t.dataset.c ? '' : t.dataset.c; return drawPicker(); }
  else if (a === 'pick') {
    const prev = S.opp[pickJ];
    S.opp[pickJ] = {id: t.dataset.id, p: 0, conf: prev && prev.conf != null ? 1 : null, alts: prev ? prev.alts : null};
    $('#picker').classList.remove('on'); predict(); pushHud();
  } else return;
  save(); render();
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.act === 'hpo') { S.hp.opp = +t.value; t.nextElementSibling.textContent = t.value + '%'; }
  if (t.dataset.act === 'hpm') { S.hp.my = +t.value; t.nextElementSibling.textContent = t.value + '%'; }
});
document.addEventListener('change', e => { if (/^hp[om]$/.test(e.target.dataset.act || '')) { save(); render(); } });
// bubble: tap opens the panel, dragging moves it
{
  const bub = $('#bubble');
  let sx = 0, sy = 0, moved = false, down = false;
  bub.addEventListener('pointerdown', e => { down = true; moved = false; sx = e.screenX; sy = e.screenY; bub.setPointerCapture(e.pointerId); });
  bub.addEventListener('pointermove', e => {
    if (!down) return;
    const dx = e.screenX - sx, dy = e.screenY - sy;
    if (Math.abs(dx) + Math.abs(dy) > 6) { moved = true; B.moveBy(Math.round(dx * devicePixelRatio), Math.round(dy * devicePixelRatio)); sx = e.screenX; sy = e.screenY; }
  });
  bub.addEventListener('pointerup', () => { down = false; if (!moved) setMode('panel'); });
}

/* ---------- boot ---------- */
function loadScript(src, sri) {
  return new Promise((res, rej) => {
    const el = document.createElement('script'); el.src = src;
    if (sri) { el.integrity = sri; el.crossOrigin = 'anonymous'; }
    el.onload = res; el.onerror = () => rej(new Error(src)); document.body.appendChild(el);
  });
}
(async function boot() {
  try {
    DATA = await (await fetch('data.json', {cache: 'no-cache'})).json();
    if (!window.calc) { try { await loadScript('vendor/calc.js'); } catch (e) {} }
    if (!window.calc) {
      const base = 'https://cdn.jsdelivr.net/npm/@smogon/calc@0.12.0/dist/';
      await loadScript(base + 'data/production.min.js', 'sha384-v0JhxpBOR5ODWMRw3AIJQJh9Ei9xD3XlpI04z+Wepm+KROkoZWZioIOc945Y/7w0');
      await loadScript(base + 'production.min.js', 'sha384-Di7AOJJICz/QnPeCJ7Qef9WsJSL/RLDYVsPIcIRpvuF1Zusx13/rtoJ0Ac8VnfwN');
    }
    Eng.init(window.calc, DATA);
    CORE = Core.create(DATA); SCR = Screen.create(CORE);
    load();
    S.opp = S.opp.map(o => (o && CORE.BY[o.id]) ? o : null);
    if (S.opp.some(Boolean)) predict();
    setMode('bubble');
    render();
    window.__ready = true;
    window.__assistState = () => S;
  } catch (e) {
    $('#body').innerHTML = `<p class="hint">불러오지 못했어요: ${esc(e.message)}</p>`;
    window.__bootError = e.message;
  }
})();
}
