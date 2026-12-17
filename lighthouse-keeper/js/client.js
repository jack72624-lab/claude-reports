// 每個人的畫面端（房主也是）：收房主送來的訊息，換成畫面上的變化。
import { $, NIGHTS, SHIP_TYPES, AIM_MIN, AIM_MAX, clamp, angDiff, lampTurn } from './config.js';
import { net, view, has } from './state.js';
import { send } from './net.js';
import { sfx } from './sfx.js';
import {
  setStatus, enterRoomUI, renderLobbyRoom, buildPanel, renderTeam, showLobbyRoom, showGame,
  renderOverlay, toast, keyTurn,
} from './ui.js';
import { onNight, fxSaved, fxWreck, fxBell, chartFxBell } from './scene.js';

export function onHostMsg(m) {
  if (!m || typeof m !== 'object') return;
  view.lastHostMsg = performance.now();
  switch (m.t) {
    case 'ping': return;
    case 'reject':
      net.rejected = true;
      setStatus('entry-status', m.why, true);
      $('btn-host').disabled = $('btn-join').disabled = false;
      if (net.peer) net.peer.destroy();
      return;
    case 'roster': {
      view.roster = m.players; view.hostId = m.hostId;
      const me = m.players.find((p) => p.id === net.myId);
      const newRoles = me ? me.roles : [];
      const changed = newRoles.join() !== view.myRoles.join();
      view.myRoles = newRoles;
      if (!net.isHost && $('lobby-room').hidden) enterRoomUI();
      renderLobbyRoom();
      if (changed || view.phase !== 'lobby') buildPanel();
      renderTeam();
      return;
    }
    case 'night':
      view.rocks = m.rocks;
      view.disp.clear();
      view.localAim = view.mouseAim = Math.PI / 2;
      onNight(m.rocks);
      return;
    case 's': onSnapshot(m); return;
  }
}

function onSnapshot(S) {
  const prevPh = view.phase;
  view.S = S;
  view.phase = S.ph;
  if (S.ph !== prevPh) onPhaseChange(prevPh, S.ph);
  for (const e of (S.ev || [])) onEvent(e);
  if (S.ph === 'intro' || S.ph === 'end' || S.ph === 'over') renderOverlay();
}

function onPhaseChange(from, to) {
  if (to === 'lobby') { showLobbyRoom(); return; }
  if (from === 'lobby') { showGame(); buildPanel(); }
  if (to === 'play') { $('overlay').hidden = true; sfx.start(); }
  if (to === 'end' || to === 'over') sfx.dawn();
}

function onEvent(e) {
  switch (e.k) {
    case 'bell': sfx.bell(); fxBell(e.s); chartFxBell(e.s); break;
    case 'saved': sfx.chime(); toast(`一艘船平安靠岸，+${e.v || 1} 點`, 'good'); fxSaved(e.x, e.y); break;
    case 'wreck': sfx.crash(); toast(e.shore ? '一艘船撞上海岸' : '一艘船觸礁', 'bad'); fxWreck(e.x, e.y); break;
    case 'lost': toast('一艘船在霧裡迷航', 'bad'); break;
    case 'fault': sfx.alarm(); toast('保險絲燒斷，燈只剩一半亮', 'bad'); buildPanel(); break;
    case 'fixed': sfx.chime(); toast('保險絲修好了', 'good'); buildPanel(); break;
    case 'wrong': sfx.buzz(); break;
    case 'overheat': sfx.alarm(); toast('發電機過熱，燈熄 6 秒', 'bad'); break;
    case 'surge': sfx.horn(); toast('濃霧湧上，光照不遠', 'bad'); break;
    case 'surgeEnd': toast('霧散了一些', 'good'); break;
    case 'buy': sfx.buy(); toast(`${e.who} 買了「${e.name}」`, 'good'); break;
    case 'toast': toast(e.msg, e.bad ? 'bad' : ''); break;
  }
}

// 每幀：燈的角度、船的顯示位置都往房主給的值平滑靠過去
let lastAimSent = 0;
export function updateLocal(dt, now) {
  const S = view.S;
  if (has('lamp') && S.ph === 'play') {
    // 方向鍵：把目標角度往那邊推
    if (keyTurn.left) view.mouseAim = clamp(view.mouseAim + 1.6 * dt, AIM_MIN, AIM_MAX);
    if (keyTurn.right) view.mouseAim = clamp(view.mouseAim - 1.6 * dt, AIM_MIN, AIM_MAX);
    // 掌燈的人自己畫面上立刻轉，再每 50ms 告訴房主一次
    const turn = lampTurn(S.up);
    view.localAim += clamp(angDiff(view.mouseAim, view.localAim), -turn * dt, turn * dt);
    if (now - lastAimSent > 50) { lastAimSent = now; send({ t: 'aim', v: view.localAim }); }
  } else if (S.aim != null) {
    view.localAim += angDiff(S.aim, view.localAim) * Math.min(1, dt * 12);
  }
  const seen = new Set();
  for (const [id, x, y, a] of (S.ships || [])) {
    seen.add(id);
    const d = view.disp.get(id);
    if (!d) view.disp.set(id, { x, y, a });
    else { const k = Math.min(1, dt * 10); d.x += (x - d.x) * k; d.y += (y - d.y) * k; d.a += angDiff(a, d.a) * k; }
  }
  for (const id of view.disp.keys()) if (!seen.has(id)) view.disp.delete(id);
}
