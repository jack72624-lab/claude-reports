// 畫面上的 HTML 部分：大廳、右邊工作面板、上方狀態列、開場／結算／升級商店、鍵盤和按鈕。
import {
  $, ROLE_INFO, ROLE_ORDER, NIGHTS, SHIP_TYPES, UPGRADES, MAX_WRECK, SHAPES, SECTOR_NAMES,
  shapeSVG, escapeHTML, fmtTime, bellCdMax, AIM_MIN, AIM_MAX,
} from './config.js';
import { net, view, has } from './state.js';
import { send } from './net.js';
import { sfx } from './sfx.js';
import { shipGlyphSVG } from './chart.js';

/* ---------- 小工具 ---------- */
export function myName() { return $('name').value.trim().slice(0, 12) || '守夜人'; }

// 狀態文字：err 變紅、loading 前面加轉圈
export function setStatus(id, text, isErr, loading) {
  const el = $(id);
  el.textContent = text || '';
  el.classList.toggle('err', !!isErr);
  el.classList.toggle('loading', !!loading && !!text);
}

// i 圖示：滑過或點一下浮出說明泡泡（說明不直接放在畫面上）
const infoIcon = (tip) => `<button type="button" class="info" aria-label="說明" data-tip="${escapeHTML(tip)}"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor"/><path d="M8 7v4.5M8 4.6v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>`;
document.addEventListener('click', (e) => {
  const b = e.target.closest('.info');
  document.querySelectorAll('.info.open').forEach((x) => { if (x !== b) x.classList.remove('open'); });
  if (b) b.classList.toggle('open');
});

export function toast(text, kind) {
  const box = $('toasts');
  const el = document.createElement('div');
  el.className = 'toast ' + (kind || '');
  el.textContent = text;
  box.appendChild(el);
  setTimeout(() => el.remove(), 3300);
  while (box.children.length > 4) box.firstChild.remove();
}

/* ---------- 大廳 ---------- */
export function showLobbyEntry() {
  document.body.classList.remove('ingame');
  $('lobby').hidden = false; $('game').hidden = true; $('overlay').hidden = true;
  $('lobby-entry').hidden = false; $('lobby-room').hidden = true;
  view.phase = 'lobby'; view.myRoles = []; view.S = null;
  net.conns.clear(); net.hostConn = null;
  $('btn-host').disabled = $('btn-join').disabled = false;
}
export function enterRoomUI() {
  $('lobby-entry').hidden = true; $('lobby-room').hidden = false;
  $('room-code').textContent = net.code;
  $('h-code').textContent = net.code;
  $('h-hosthint').hidden = !net.isHost;
  setStatus('entry-status', '');
}
export function showLobbyRoom() {
  document.body.classList.remove('ingame');
  $('lobby').hidden = false; $('game').hidden = true; $('overlay').hidden = true;
  enterRoomUI(); renderLobbyRoom();
}
export function showGame() {
  document.body.classList.add('ingame');
  $('lobby').hidden = true; $('game').hidden = false;
}

export function renderLobbyRoom() {
  const ul = $('player-list');
  ul.innerHTML = '';
  for (const p of view.roster) {
    const li = document.createElement('li');
    const left = document.createElement('span');
    left.textContent = p.name;
    const tag = (t) => { const y = document.createElement('span'); y.className = 'you'; y.textContent = t; left.appendChild(y); };
    if (p.id === net.myId) tag('你');
    if (p.id === view.hostId) tag('房主');
    const right = document.createElement('span');
    right.className = 'roles';
    right.textContent = p.roles.map((r) => ROLE_INFO[r].name).join('＋');
    li.append(left, right);
    ul.appendChild(li);
  }
  // 四份工作：名字＋i，說明收在 i 裡
  $('role-guide').innerHTML = ROLE_ORDER.map((r) => `<div>${roleIcon(r)}<b>${ROLE_INFO[r].name}</b>${infoIcon(ROLE_INFO[r].tip)}</div>`).join('');
  const n = view.roster.length;
  $('btn-start').hidden = !net.isHost; $('btn-shuffle').hidden = !net.isHost || n < 2;
  $('btn-start').querySelector('span').textContent = n <= 1 ? '單人試玩' : '開始第一夜';
  setStatus('room-status', net.isHost
    ? (n <= 1 ? '等待隊友加入，或先單人試玩' : `${n} 人到齊`)
    : '等待房主開始', false, !net.isHost || n <= 1);
}

// 四份工作各自的小圖示
function roleIcon(r) {
  const p = {
    chart: '<path d="M3 5l5-2 6 2 5-2v14l-5 2-6-2-5 2z" /><path d="M8 3v14M14 5v14"/>',
    lamp: '<path d="M9 21h6M10 21V11h4v10M8 11h8l-1-4H9z"/><path d="M12 3v1M5 6l1 1M19 6l-1 1"/>',
    engine: '<circle cx="12" cy="12" r="3.2"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/>',
    bell: '<path d="M6 16V11a6 6 0 0112 0v5l2 2H4z"/><path d="M10 20a2 2 0 004 0"/>',
  }[r];
  return `<svg class="ricon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
}

/* ---------- 右邊的工作面板：照「我負責哪些工作」組出來 ---------- */
const ui = {};
export function buildPanel() {
  const panel = $('panel');
  panel.innerHTML = '';
  const S = view.S;
  const fault = S && S.gen && S.gen.fault;

  // 求救碼卡：拿到的人才看得到，放最上面
  if (fault && fault.holder === net.myId) {
    const c = document.createElement('div');
    c.className = 'card alert';
    c.innerHTML = `<h3>機房求救碼${infoIcon('唸給顧機房的人聽，他要照這個順序按開關。')}</h3>
      <div class="shape-row">${fault.code.map((i) => `<div class="shape">${shapeSVG(i, '#f4c26b')}<span>${SHAPES[i]}</span></div>`).join('')}</div>`;
    panel.appendChild(c);
  }

  for (const r of ROLE_ORDER) {
    if (!has(r)) continue;
    const c = document.createElement('div');
    c.className = 'card';
    let body = '';
    if (r === 'chart') body = `<div class="legend">
        ${SHIP_TYPES.map((t, i) => `<div>${shipGlyphSVG(i)}<span>${t.name}</span><em>${['小、慢', '大、轉很慢', '快、亂轉'][i]}</em></div>`).join('')}
        <div><svg viewBox="0 0 30 15" width="30" height="15" aria-hidden="true"><circle cx="15" cy="7.5" r="6" fill="rgba(168,56,47,.6)" stroke="#a8382f" stroke-width="1.5"/></svg><span>暗礁</span><em>撞到就沉</em></div>
      </div>`;
    if (r === 'lamp') body = `<div class="gauge"><div class="lbl"><span>燈的亮度</span><span id="u-power"></span></div><div class="bar"><div class="fill" id="u-powerbar" style="background:var(--lamp)"></div></div></div>
      <div class="kbd-row"><kbd>滑鼠左右</kbd><kbd>←</kbd><kbd>→</kbd></div>`;
    if (r === 'engine') body = `
      <div class="gauge"><div class="lbl"><span>油量</span><span id="u-fuel"></span></div><div class="bar"><div class="fill" id="u-fuelbar" style="background:var(--ok)"></div></div></div>
      <div class="gauge"><div class="lbl"><span>溫度</span><span id="u-heat"></span></div><div class="bar"><div class="fill" id="u-heatbar"></div></div></div>
      <div class="pump-track" title="指針在綠區時按，油加最多"><div class="pump-zone"></div><div class="pump-needle" id="u-needle"></div></div>
      <div class="btn-grid c3">
        <button class="kbtn" id="b-pump">${svgI('<path d="M12 3v10M8 9l4 4 4-4"/><path d="M5 15v4h14v-4"/>')}幫浦<kbd>空白鍵</kbd></button>
        <button class="kbtn" id="b-vent">${svgI('<path d="M4 8h10a3 3 0 100-3M4 12h14a3 3 0 110 3M4 16h8"/>')}洩壓<kbd>按住 V</kbd></button>
        <button class="kbtn" id="b-boost">${svgI('<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>')}加壓<kbd>按住 B</kbd></button>
      </div>
      <div id="u-fault" ${fault ? '' : 'hidden'}>
        <p class="warn-line">保險絲燒斷：向隊友要求救碼</p>
        <div class="btn-grid c4">${SHAPES.map((n, i) => `<button class="kbtn" data-sw="${i}">${shapeSVG(i)}<span>${n}</span><kbd>${[7, 8, 9, 0][i]}</kbd></button>`).join('')}</div>
        <div class="dots" id="u-dots"><i></i><i></i><i></i></div>
      </div>`;
    if (r === 'bell') body = `<div class="btn-grid c3">${SECTOR_NAMES.map((n, i) => `<button class="kbtn" data-bell="${i}">${svgI('<path d="M6 16V11a6 6 0 0112 0v5l2 2H4z"/><path d="M10 20a2 2 0 004 0"/>')}${n}區<kbd>${i + 1}</kbd></button>`).join('')}</div>
      <div class="cool"><div id="u-bellcd"></div></div>`;
    c.innerHTML = `<h3>${roleIcon(r)}${ROLE_INFO[r].name}${infoIcon(ROLE_INFO[r].tip)}</h3>${body}`;
    panel.appendChild(c);
  }

  const team = document.createElement('div');
  team.className = 'card';
  team.innerHTML = `<h3 class="plain">隊友</h3><div class="team" id="u-team"></div>`;
  panel.appendChild(team);
  renderTeam();

  ui.power = $('u-power'); ui.powerbar = $('u-powerbar');
  ui.fuel = $('u-fuel'); ui.fuelbar = $('u-fuelbar'); ui.heat = $('u-heat'); ui.heatbar = $('u-heatbar');
  ui.needle = $('u-needle'); ui.bellcd = $('u-bellcd'); ui.dots = $('u-dots'); ui.fault = $('u-fault');
  ui.bells = [...panel.querySelectorAll('[data-bell]')];
  if ($('b-pump')) $('b-pump').onclick = pump;
  bindHold($('b-vent'), 'vent'); bindHold($('b-boost'), 'boost');
  panel.querySelectorAll('[data-sw]').forEach((b) => (b.onclick = () => send({ t: 'sw', i: +b.dataset.sw })));
  ui.bells.forEach((b) => (b.onclick = () => ringBell(+b.dataset.bell)));
  $('aimbar').hidden = !has('lamp') || has('chart'); // 第一人稱時才需要方位條
}
const svgI = (p) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;

export function renderTeam() {
  const el = $('u-team');
  if (!el) return;
  el.innerHTML = '';
  for (const p of view.roster) {
    const d = document.createElement('div');
    const b = document.createElement('b'); b.textContent = p.name + (p.id === net.myId ? '（你）' : '');
    d.append(b, document.createTextNode('　' + p.roles.map((r) => ROLE_INFO[r].name).join('＋')));
    el.appendChild(d);
  }
}

/* ---------- 操作 ---------- */
// 按住才有效的按鈕（洩壓、加壓）：按住、放開、移出、視窗失焦都要處理
const holding = { vent: false, boost: false };
function setHold(kind, on) {
  if (holding[kind] === on) return;
  holding[kind] = on;
  send({ t: kind, on });
  const b = $(kind === 'vent' ? 'b-vent' : 'b-boost'); if (b) b.classList.toggle('on', on);
}
const byPointer = { vent: false, boost: false };
function bindHold(btn, kind) {
  if (!btn) return;
  btn.onpointerdown = (e) => { e.preventDefault(); byPointer[kind] = true; setHold(kind, true); };
  btn.onpointerleave = () => { byPointer[kind] = false; setHold(kind, false); };
}
// 放開聽在整個視窗：故障、名單變動會把面板整個重畫，按著的那顆按鈕被換掉後收不到自己的 pointerup
const releasePointer = () => { for (const k of ['vent', 'boost']) if (byPointer[k]) { byPointer[k] = false; setHold(k, false); } };
window.addEventListener('pointerup', releasePointer);
window.addEventListener('pointercancel', releasePointer);

// 幫浦小遊戲：指針左右擺，在綠區按算「好」
export function needlePos() { return 0.5 + 0.5 * Math.sin(performance.now() / 1000 * Math.PI * 2 / 1.5); }
let lastPump = 0;
function pump() {
  if (!has('engine') || view.phase !== 'play') return;
  const now = performance.now(); if (now - lastPump < 180) return; lastPump = now; // 防連按
  const p = needlePos();
  const good = p > 0.4 && p < 0.6;
  send({ t: 'pump', good });
  sfx.pump(good);
  const b = $('b-pump'); if (b) { b.classList.remove('flash-good', 'flash-bad'); void b.offsetWidth; b.classList.add(good ? 'flash-good' : 'flash-bad'); }
}
function ringBell(s) { if (has('bell') && view.phase === 'play' && !(view.S && view.S.bellCd > 0)) send({ t: 'bell', s }); }

// 掌燈：方向鍵也能轉（按住時，目標角度一直往那邊推）
export const keyTurn = { left: false, right: false };

addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (view.phase !== 'play') return;
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) pump(); }
  if (has('engine') && e.code === 'KeyV') setHold('vent', true);
  if (has('engine') && e.code === 'KeyB') setHold('boost', true);
  if (has('engine')) { const i = ['Digit7', 'Digit8', 'Digit9', 'Digit0'].indexOf(e.code); if (i >= 0 && !e.repeat) send({ t: 'sw', i }); }
  if (has('bell')) { const i = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code); if (i >= 0 && !e.repeat) ringBell(i); }
  if (has('lamp') && (e.code === 'ArrowLeft' || e.code === 'KeyA')) { e.preventDefault(); keyTurn.left = true; }
  if (has('lamp') && (e.code === 'ArrowRight' || e.code === 'KeyD')) { e.preventDefault(); keyTurn.right = true; }
});
addEventListener('keyup', (e) => {
  if (e.code === 'KeyV') setHold('vent', false);
  if (e.code === 'KeyB') setHold('boost', false);
  if (e.code === 'ArrowLeft' || e.code === 'KeyA') keyTurn.left = false;
  if (e.code === 'ArrowRight' || e.code === 'KeyD') keyTurn.right = false;
});
addEventListener('blur', () => { setHold('vent', false); setHold('boost', false); keyTurn.left = keyTurn.right = false; });

/* ---------- 每幀更新：狀態列、面板數字 ---------- */
export function updateHeader() {
  const S = view.S;
  $('h-night').textContent = NIGHTS[S.n].name;
  $('h-time').textContent = fmtTime(S.left || 0);
  $('h-saved').textContent = S.saved || 0;
  $('h-lost').textContent = S.lost || 0;
  $('h-wreck').textContent = `${S.wrecked || 0} / ${MAX_WRECK}`;
  $('h-wreck-wrap').classList.toggle('warn', (S.wrecked || 0) >= MAX_WRECK - 1);
  $('h-bank').textContent = S.bank || 0;
}

export function updatePanel() {
  const S = view.S;
  const p = S.power || 0;
  if (ui.power) { ui.power.textContent = p <= 0 ? '熄滅' : Math.round(p * 100) + '%'; ui.powerbar.style.width = Math.min(100, (p / 1.35) * 100) + '%'; }
  if (ui.fuel && S.gen) {
    ui.fuel.textContent = Math.round(S.gen.fuel) + '%'; ui.fuelbar.style.width = S.gen.fuel + '%';
    ui.fuelbar.style.background = S.gen.fuel < 20 ? 'var(--danger)' : 'var(--ok)';
    ui.heat.textContent = S.gen.overheat ? '過熱' : Math.round(S.gen.heat) + '°';
    ui.heatbar.style.width = S.gen.heat + '%';
    ui.heatbar.style.background = S.gen.heat > 80 || S.gen.overheat ? 'var(--danger)' : S.gen.heat > 55 ? 'var(--lamp)' : '#7aa7d8';
    ui.needle.style.left = needlePos() * 100 + '%';
    if (ui.fault) {
      const f = S.gen.fault;
      ui.fault.hidden = !f;
      if (f && ui.dots) [...ui.dots.children].forEach((d, i) => d.classList.toggle('done', i < f.prog));
    }
  }
  if (ui.bellcd) {
    const cd = S.bellCd || 0;
    ui.bellcd.style.width = (1 - cd / bellCdMax(S.up)) * 100 + '%';
    for (const b of ui.bells) b.disabled = cd > 0 || S.ph !== 'play'; // 冷卻中看得出按不了
  }
  // 方位條：燈現在指哪（亮點）、滑鼠要它去哪（空心）
  if (!$('aimbar').hidden) {
    const toPct = (a) => ((AIM_MAX - a) / (AIM_MAX - AIM_MIN)) * 100;
    $('aim-now').style.left = toPct(view.localAim) + '%';
    $('aim-want').style.left = toPct(view.mouseAim) + '%';
  }
  // 求救碼卡的有無要跟著換（拿到碼的人會變）
  const f = S.gen && S.gen.fault;
  const want = !!(f && f.holder === net.myId);
  const haveCard = !!$('panel').querySelector('.card.alert');
  if (want !== haveCard) buildPanel();
}

/* ---------- 開場／結算／升級商店 ---------- */
export function renderOverlay() {
  const S = view.S;
  const box = $('ov-box');
  const ov = $('overlay');
  if (ov.hidden) { ov.hidden = false; ov.classList.remove('show'); void ov.offsetWidth; ov.classList.add('show'); }
  // 內容沒變就不重畫，避免按鈕一直被換掉
  const key = [S.ph, S.n, S.results ? S.results.length : 0, S.bank, Object.keys(S.up || {}).join()].join('|');
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  const cfg = NIGHTS[S.n];
  if (S.ph === 'intro') {
    const count = [0, 1, 2].map((t) => cfg.types.filter((x) => x === t).length);
    box.innerHTML = `<h2 class="ov-title">${cfg.name}</h2><p class="ov-sub">${cfg.sub}</p>
      <div class="ov-ships">${count.map((c, t) => c ? `<div>${shipGlyphSVG(t)}<b>${c}</b>${SHIP_TYPES[t].name}</div>` : '').join('')}</div>
      <p class="ov-foot">觸礁 ${MAX_WRECK} 艘即失敗</p>`;
    return;
  }
  const r = S.results[S.results.length - 1];
  const stats = (x) => `<div class="ov-stats"><div><b>${x.saved}</b>平安靠岸</div><div><b>${x.lost}</b>迷航</div><div><b>${x.wrecked}</b>觸礁</div></div>`;
  const titles = (x) => x.titles && x.titles.length ? `<div class="titles">${x.titles.map((t) =>
    `<div class="tcard"><span class="tname">${escapeHTML(t.name)}</span><b>${escapeHTML(t.title)}</b><span class="tline">${escapeHTML(t.line)}</span></div>`).join('')}</div>` : '';
  let html;
  if (S.ph === 'over') {
    const tot = S.results.filter((x) => x.ok).reduce((a, x) => ({ saved: a.saved + x.saved, lost: a.lost + x.lost, wrecked: a.wrecked + x.wrecked, total: a.total + x.total }), { saved: 0, lost: 0, wrecked: 0, total: 0 });
    const pct = tot.total ? tot.saved / tot.total : 0;
    const verdict = pct >= 0.85 ? '整個港口都記得你們的名字。' : pct >= 0.6 ? '大部分的船都回家了。' : '撐過來了。下次可以救更多。';
    // 上面的數字是整局加總、稱號只看最後一夜，加小標分清楚
    html = `<h2 class="ov-title">天亮了</h2><p class="ov-sub">${verdict}</p>${stats(tot)}<p class="ov-foot">最後一夜的稱號</p>${titles(r)}`;
    html += net.isHost ? `<div class="ov-actions"><button class="btn primary" data-act="start">${svgI('<path d="M4 12a8 8 0 1 0 3-6.2M4 4v4h4"/>')}<span>從第一夜重來</span></button><button class="btn" data-act="lobby">${svgI('<path d="M4 11l8-7 8 7M6 10v10h12V10"/>')}<span>回大廳</span></button></div>` : `<p class="ov-foot loading">等待房主</p>`;
  } else {
    html = r.ok
      ? `<h2 class="ov-title">${cfg.name}守住了</h2>${stats(r)}`
      : `<h2 class="ov-title">${cfg.name}失敗</h2><p class="ov-sub">${escapeHTML(r.why)}</p>${stats(r)}`;
    html += titles(r);
    html += shopHTML(S, r);
    html += net.isHost
      ? `<div class="ov-actions"><button class="btn primary" data-act="next">${svgI('<path d="M5 12h14M13 6l6 6-6 6"/>')}<span>${r.ok ? '進入' + NIGHTS[S.n + 1].name : '重試這一夜'}</span></button><button class="btn" data-act="lobby">${svgI('<path d="M4 11l8-7 8 7M6 10v10h12V10"/>')}<span>回大廳</span></button></div>`
      : `<p class="ov-foot loading">等待房主進入下一夜</p>`;
  }
  box.innerHTML = html;
  box.querySelectorAll('[data-act]').forEach((b) => (b.onclick = () => {
    const act = b.dataset.act;
    if (act === 'start') { send({ t: 'lobby' }); send({ t: 'start' }); } else send({ t: act });
  }));
  box.querySelectorAll('[data-buy]').forEach((b) => (b.onclick = () => send({ t: 'buy', k: b.dataset.buy })));
}

// 升級商店：點數全隊共用，誰都能買
function shopHTML(S, r) {
  const items = UPGRADES.map((u) => {
    const owned = S.up && S.up[u.key];
    const poor = !owned && (S.bank || 0) < u.cost;
    const why = owned ? '已擁有' : poor ? `還差 ${u.cost - (S.bank || 0)} 點` : '';
    return `<button class="shop-item${owned ? ' owned' : ''}" data-buy="${u.key}" ${owned || poor ? 'disabled' : ''} title="${why}">
      <span class="sname">${u.name}</span><span class="sdesc">${u.desc}</span>
      <span class="scost">${owned ? svgI('<path d="M5 12l5 5 9-10"/>') : `${u.cost} 點`}</span></button>`;
  }).join('');
  return `<div class="shop"><div class="shop-head"><span>燈塔升級</span>${infoIcon('每救回一艘船得點數（貨輪 2 點，其他 1 點）。點數全隊共用，誰都能買，買了整局有效。')}<span class="bank">剩 <b>${S.bank || 0}</b> 點${r.earned ? `（這夜 +${r.earned}）` : ''}</span></div>
    <div class="shop-grid">${items}</div></div>`;
}
