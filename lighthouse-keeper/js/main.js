// 進入點：綁按鈕、開 3D、跑每一幀。
import { $ } from './config.js';
import { net, view } from './state.js';
import { hostRoom, joinRoom, send, startHeartbeat } from './net.js';
import { host } from './host.js';
import { sfx } from './sfx.js';
import { setStatus, updateHeader, updatePanel } from './ui.js';
import { updateLocal } from './client.js';
import { initScene, renderFrame, pointerToAim, setLobbyMode, tickChartFx } from './scene.js';

// 給自動測試看的把手（玩家用不到）
window.host = host; window.view = view; window.net = net;

// 有些瀏覽器（Safari 擋所有 cookie、App 內建瀏覽器）讀寫 localStorage 會直接丟錯，記不住名字就算了
try { $('name').value = localStorage.getItem('lk-name') || ''; } catch { /* 不記名字 */ }
$('name').addEventListener('input', () => { try { localStorage.setItem('lk-name', $('name').value); } catch { /* 同上 */ } });
const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom) $('join-code').value = urlRoom.toUpperCase().slice(0, 4);

$('btn-host').onclick = () => { sfx.init(); $('btn-host').disabled = $('btn-join').disabled = true; hostRoom(); };
$('btn-join').onclick = () => {
  const code = $('join-code').value.trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) { setStatus('entry-status', '房號是四個英文字母', true); return; }
  sfx.init(); $('btn-host').disabled = $('btn-join').disabled = true; joinRoom(code);
};
$('join-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-join').click(); });
$('btn-start').onclick = () => send({ t: 'start' });
$('btn-shuffle').onclick = () => send({ t: 'shuffle' });
$('btn-copy').onclick = async () => {
  const url = location.origin + location.pathname + '?room=' + net.code;
  try { await navigator.clipboard.writeText(url); setStatus('copy-status', '已複製'); }
  catch { setStatus('copy-status', url); }
  setTimeout(() => setStatus('copy-status', ''), 2500);
};
startHeartbeat();

// 3D：開不起來（很舊的電腦或關掉硬體加速）就直接講，不要黑畫面
const ok3d = initScene($('sea'));
if (!ok3d) {
  setStatus('entry-status', '這個瀏覽器開不了 3D 畫面。請用新版 Chrome、Edge 或 Safari，並打開「硬體加速」。', true);
  $('btn-host').disabled = $('btn-join').disabled = true;
}
if (typeof supabase === 'undefined') setStatus('entry-status', '連線元件沒載入，檢查網路後重新整理', true);

// 滑鼠 → 燈要轉去哪
$('stage').addEventListener('pointermove', (e) => {
  if (!view.myRoles.includes('lamp') || view.phase !== 'play') return;
  const a = pointerToAim(e, $('sea').getBoundingClientRect());
  if (a != null) view.mouseAim = a;
});

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  const inGame = !$('game').hidden && view.S && view.S.ph !== 'lobby';
  if (inGame) { updateLocal(dt, now); tickChartFx(dt); }
  if (ok3d) { setLobbyMode(!inGame); renderFrame(dt, now / 1000); }
  if (inGame) { updatePanel(); updateHeader(); }
  // 簡單的每秒幀數，給自動測試讀
  view.fps = view.fps ? view.fps * 0.95 + (1 / Math.max(dt, 1e-3)) * 0.05 : 60;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
