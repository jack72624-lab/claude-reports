// 連線層：開房、加入、送訊息、心跳。
// 2026-12-17 從 PeerJS（瀏覽器對瀏覽器直連）換成 Supabase Realtime 的 broadcast 頻道：
// 大家都連到 Supabase 伺服器、由伺服器轉送，不用兩台電腦直連，所以網路擋直連也連得上。
// supabase-js 是在 index.html 用一般 <script> 載的全域 supabase。
//
// 一間房＝一個頻道（PREFIX＋房號），裡面只有兩種事件：
//   'h'：房主 → 大家，payload { m: 訊息, to?: 只給某人時填他的 id }
//   'c'：朋友 → 房主，payload { from: 自己的 id, m: 訊息 }
// Supabase 免費方案每秒最多 100 則（送出 1 則＋每個收到的人各算 1 則），
// 所以房主每 100ms 才送一次現況（js/host.js 的 tick）、掌燈每 150ms 才送一次角度（js/client.js）。
import { PREFIX, SB_URL, SB_KEY } from './config.js';
import { net, view } from './state.js';
import { host } from './host.js';
import { onHostMsg } from './client.js';
import { setStatus, enterRoomUI, showLobbyEntry, myName } from './ui.js';

// 連線失敗時把「開房」「加入」按鈕放回來，讓他能再試
const unlock = () => { document.getElementById('btn-host').disabled = document.getElementById('btn-join').disabled = false; };

// Supabase 連線只開一條，開房、加入都共用
let sb = null;
const client = () => sb || (sb = window.supabase.createClient(SB_URL, SB_KEY));

function makeCode() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // 拿掉 I、L、O，唸房號時不會聽錯
  return Array.from({ length: 4 }, () => A[(Math.random() * A.length) | 0]).join('');
}
// 每個人自己的 id（以前是 PeerJS 發的，現在自己產）
const makeId = () => Math.random().toString(36).slice(2, 10);

// 開新頻道；舊的先關掉，不然會同時待在兩間房
function openChannel(code) {
  leave();
  const ch = client().channel(PREFIX + code, { config: { broadcast: { self: false } } });
  net.ch = ch;
  return ch;
}

// 離開現在這間房（被拒絕、房主走了、要開新房都會叫）
export function leave() {
  if (net.ch) { const ch = net.ch; net.ch = null; client().removeChannel(ch); }
  net.live = false;
}

// 頻道送訊息。還沒連上就不送：supabase-js 在沒連上時會改走 REST 慢慢送，那樣順序會亂
function chSend(event, payload) {
  if (net.ch && net.live) net.ch.send({ type: 'broadcast', event, payload });
}

const subscribeErrorText = '連不上連線伺服器。檢查網路後再試一次。';

// 開房
export function hostRoom() {
  net.isHost = true;
  net.myId = null; // 下面的逾時和錯誤訊息都靠它判斷「開好了沒」
  net.code = makeCode();
  setStatus('entry-status', '開房中', false, true);
  const ch = openChannel(net.code);
  ch.on('broadcast', { event: 'c' }, ({ payload }) => onClientMsg(payload || {}));
  // 房主自己送的 h 不會回到自己這裡（self:false），所以收到 h＝這個房號已經有別的房主（房號撞到）。
  // 先開的那個房主大廳時每 2 秒 ping 一次，後開的在開房 4 秒內就聽得到 → 後開的換一個房號重開。
  // 只讓「剛開 4 秒內」的換：先開的房主可能已經把房號唸給朋友了，換掉朋友會走錯房。
  // 撞號機率約 1/28 萬，兩邊都開超過 4 秒才撞到的情況不處理
  let openedAt = 0;
  ch.on('broadcast', { event: 'h' }, () => {
    if (net.ch === ch && openedAt && performance.now() - openedAt < 4000 && host.players.length === 1) hostRoom();
  });
  ch.subscribe((status) => {
    if (net.ch !== ch) return; // 已經換房了，舊頻道的通知不理
    if (status === 'SUBSCRIBED') {
      net.live = true;
      if (net.myId) return; // 斷線後自己接回來：遊戲照跑，不用重開
      net.myId = makeId();
      openedAt = performance.now();
      host.reset();
      host.addPlayer(net.myId, myName());
      enterRoomUI();
    } else {
      net.live = false; // CHANNEL_ERROR／TIMED_OUT／CLOSED：supabase-js 會自己重接，接上會再收到 SUBSCRIBED
      if (!net.myId && status !== 'CLOSED') { leave(); setStatus('entry-status', subscribeErrorText, true); unlock(); }
    }
  });
  // 伺服器一直不回應：15 秒還沒開好就放棄，別讓畫面一直停在「開房中」
  setTimeout(() => {
    if (!net.myId && net.ch === ch) {
      leave();
      setStatus('entry-status', '連線伺服器沒有回應。過幾秒再按一次「開房」。', true);
      unlock();
    }
  }, 15000);
}

// 房主收到朋友的訊息
function onClientMsg({ from, m }) {
  if (!from || !m || typeof m !== 'object') return;
  // 頻道是公開的，from 是對方自己填的。至少擋掉「冒用房主 id」：房主自己的操作不走頻道（見 send()）
  if (from === net.myId) return;
  // 斷線接回來的朋友會再送 hello：他斷線那段可能漏掉名單或這一夜的礁石，補送給他
  if (m.t === 'hello' && net.conns.has(from)) {
    host.sendRoster();
    if (host.G.ph !== 'lobby' && host.G.rocks) sendTo(from, { t: 'night', n: host.G.night, rocks: host.G.rocks });
  }
  if (m.t === 'bye') { net.conns.delete(from); host.removePlayer(from); return; } // 朋友關掉分頁
  if (m.t === 'hello' && !net.conns.has(from)) {
    // 房間滿了、或正在玩，就請對方等一下
    if (host.players.length >= 4) return sendTo(from, { t: 'reject', why: '這間房已經滿 4 個人了。' });
    if (host.G.ph !== 'lobby') return sendTo(from, { t: 'reject', why: '這間房正在玩，等這一局結束再加入。' });
    net.conns.set(from, {
      lastSeen: performance.now(),
      // host.js 心跳 25 秒沒消息會叫 close()：告訴他被移出房間
      close: () => sendTo(from, { t: 'reject', why: '你斷線太久，被移出房間了。重新加入就好。' }),
    });
  }
  // 只收已經被放進房間的人的訊息（被拒絕的人送來的東西不算數）
  const c = net.conns.get(from);
  if (!c) return;
  c.lastSeen = performance.now();
  host.onMsg(from, m);
}

export function joinRoom(code) {
  net.isHost = false;
  net.rejected = false;
  net.accepted = false;
  net.code = code;
  net.myId = makeId();
  view.lastHostMsg = 0; // 上一間房的「房主最後一次說話」時間要清掉，不然心跳會把新房間誤判成房主離開
  setStatus('entry-status', '連線中', false, true);
  const ch = openChannel(code);
  let subscribed = false;
  ch.on('broadcast', { event: 'h' }, ({ payload }) => {
    if (net.ch !== ch || !payload || !payload.m) return;
    const { m, to } = payload;
    if (to && to !== net.myId) return; // 給別人的
    if (m.t === 'bye') { if (net.accepted) hostGone(); return; }
    // 還沒被房主收進名單前，只聽「拒絕」和「有我的名單」。不然會看到別人的遊戲畫面
    if (!net.accepted) {
      if (m.t === 'roster' && m.players.some((p) => p.id === net.myId)) net.accepted = true;
      else if (m.t !== 'reject') return;
    }
    onHostMsg(m);
  });
  ch.subscribe((status) => {
    if (net.ch !== ch) return;
    if (status === 'SUBSCRIBED') {
      net.live = true;
      // 第一次連上、或斷線（鎖螢幕、切 App）後接回來，都再打一次招呼。房主那邊已經有我就不會重複加
      chSend('c', { from: net.myId, m: { t: 'hello', name: myName() } });
      if (subscribed) return;
      subscribed = true;
      // 連上伺服器了，10 秒內房主沒回 → 這個房號沒有房主在
      setTimeout(() => {
        if (net.ch === ch && !net.accepted && !net.rejected) {
          leave();
          setStatus('entry-status', `找不到房號 ${code} 的房間。確認房號沒打錯，或請房主確認他開房的分頁還開著。`, true);
          unlock();
        }
      }, 10000);
    } else {
      net.live = false;
      if (!subscribed && status !== 'CLOSED') { leave(); setStatus('entry-status', subscribeErrorText, true); unlock(); }
    }
  });
  // 伺服器一直不回應時 SUBSCRIBED 永遠不會來，上面那支 10 秒計時器也不會啟動，所以外面再放一支
  setTimeout(() => {
    if (!subscribed && net.ch === ch) {
      leave();
      setStatus('entry-status', '連線伺服器沒有回應。過幾秒再按一次「加入」。', true);
      unlock();
    }
  }, 15000);
}

export function hostGone() {
  if (net.rejected) return; // 被拒絕時已經顯示原因了，別蓋掉
  leave();
  showLobbyEntry();
  setStatus('entry-status', '房主離開了，這間房關掉了。', true);
}

// 統一的「送出我的操作」：房主直接交給自己的遊戲世界，其他人送給房主
export function send(msg) {
  if (net.isHost) host.onMsg(net.myId, msg);
  else chSend('c', { from: net.myId, m: msg });
}

// 房主廣播給所有人（包含自己的畫面）
export function broadcast(msg) {
  chSend('h', { m: msg });
  onHostMsg(msg);
}

// 房主只送給某一個人
function sendTo(id, msg) { chSend('h', { to: id, m: msg }); }

// 朋友端的心跳：每 2 秒跟房主說一聲「我還在」；房主 10 秒沒消息就當他離開了
export function startHeartbeat() {
  setInterval(() => {
    if (net.isHost || !net.accepted || !view.lastHostMsg) return;
    send({ t: 'ping' });
    if (performance.now() - view.lastHostMsg > 10000) { view.lastHostMsg = 0; hostGone(); }
  }, 2000);
  // 關掉分頁時先講一聲，對方不用等 25 秒（房主）／10 秒（朋友）才發現
  window.addEventListener('pagehide', () => {
    if (!net.live) return;
    if (net.isHost) chSend('h', { m: { t: 'bye' } });
    else if (net.accepted) chSend('c', { from: net.myId, m: { t: 'bye' } });
  });
}
