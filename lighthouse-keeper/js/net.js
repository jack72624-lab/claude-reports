// 連線層：開房、加入、送訊息、心跳。PeerJS 是在 index.html 用一般 <script> 載的全域 Peer。
import { PREFIX } from './config.js';
import { net, view } from './state.js';
import { host } from './host.js';
import { onHostMsg } from './client.js';
import { setStatus, enterRoomUI, showLobbyEntry, myName } from './ui.js';

// 連線失敗時把「開房」「加入」按鈕放回來，讓他能再試
const unlock = () => { document.getElementById('btn-host').disabled = document.getElementById('btn-join').disabled = false; };

function makeCode() {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // 拿掉 I、L、O，唸房號時不會聽錯
  return Array.from({ length: 4 }, () => A[(Math.random() * A.length) | 0]).join('');
}

function peerErrorText(e) {
  const map = {
    'peer-unavailable': '找不到這間房。確認房號，或請房主重開一次。',
    'network': '連不上配對伺服器。檢查網路後再試一次。',
    'server-error': '配對伺服器暫時有問題，過一下再試。',
    'socket-error': '連不上配對伺服器。檢查網路後再試一次。',
    'browser-incompatible': '這個瀏覽器不支援，請改用 Chrome、Edge 或 Safari。',
    'webrtc': '跟朋友的直接連線失敗。可能是公司或學校網路擋住了。',
  };
  return map[e.type] || `連線出錯（${e.type || e.message}）`;
}

// 已經連上、但還沒送 hello（還沒進名單）的人數，排除自己這條
function pendingHello(self) {
  let n = 0;
  for (const [pid, c] of net.conns) if (c !== self && !host.players.some((p) => p.id === pid)) n++;
  return n;
}

// 開房：用「前綴＋房號」當自己的 ID，朋友拿房號就找得到
export function hostRoom() {
  net.isHost = true;
  net.myId = null; // 之前當過朋友的話這裡還留著舊 ID，下面的逾時和錯誤訊息都靠它判斷「開好了沒」
  net.code = makeCode();
  setStatus('entry-status', '開房中', false, true);
  const peer = new Peer(PREFIX + net.code, { debug: 1 });
  net.peer = peer;
  peer.on('open', (id) => {
    net.myId = id;
    host.reset();
    host.addPlayer(id, myName());
    enterRoomUI();
  });
  peer.on('connection', (conn) => {
    conn.on('open', () => {
      // 房間滿了、或正在玩，就請對方等一下
      if (host.players.length + pendingHello(conn) >= 4) { conn.send({ t: 'reject', why: '這間房已經滿 4 個人了。' }); setTimeout(() => conn.close(), 300); return; }
      if (host.G.ph !== 'lobby') { conn.send({ t: 'reject', why: '這間房正在玩，等這一局結束再加入。' }); setTimeout(() => conn.close(), 300); return; }
      conn.lastSeen = performance.now();
      net.conns.set(conn.peer, conn);
    });
    // 只收已經被放進房間的人的訊息（被拒絕的人送來的 hello 不算數）
    conn.on('data', (d) => { if (net.conns.has(conn.peer)) { conn.lastSeen = performance.now(); host.onMsg(conn.peer, d); } });
    conn.on('close', () => { net.conns.delete(conn.peer); host.removePlayer(conn.peer); });
    conn.on('error', () => { net.conns.delete(conn.peer); host.removePlayer(conn.peer); });
  });
  peer.on('error', (e) => {
    if (e.type === 'unavailable-id') { peer.destroy(); hostRoom(); return; } // 房號撞到別人，換一個
    setStatus(net.myId ? 'room-status' : 'entry-status', peerErrorText(e), true);
    if (!net.myId) unlock();
  });
  // 配對伺服器（0.peerjs.com）偶爾不回應：15 秒還沒開好就放棄，別讓畫面一直停在「開房中」
  // net.peer === peer：房號撞號重開時，舊的這支計時器不能去關新的那支
  setTimeout(() => {
    if (!net.myId && net.peer === peer && !peer.destroyed) {
      peer.destroy();
      setStatus('entry-status', '配對伺服器沒有回應。過幾秒再按一次「開房」。', true);
      unlock();
    }
  }, 15000);
  // 跟配對伺服器斷線不影響已經連上的朋友，但新朋友會進不來，所以試著接回去
  peer.on('disconnected', () => { if (!peer.destroyed) peer.reconnect(); });
}

export function joinRoom(code) {
  net.isHost = false;
  net.rejected = false;
  net.code = code;
  net.myId = null;
  view.lastHostMsg = 0; // 上一間房的「房主最後一次說話」時間要清掉，不然心跳會把新房間誤判成房主離開
  setStatus('entry-status', '連線中', false, true);
  const peer = new Peer({ debug: 1 });
  net.peer = peer;
  let opened = false;
  peer.on('open', (id) => {
    net.myId = id;
    const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
    net.hostConn = conn;
    conn.on('open', () => { opened = true; conn.send({ t: 'hello', name: myName() }); });
    conn.on('data', onHostMsg);
    conn.on('close', () => { if (opened) hostGone(); });
    // 10 秒還沒連上就告訴他，不要讓他乾等
    setTimeout(() => { if (!opened && !net.rejected) { setStatus('entry-status', '一直連不上。確認房號，或請房主確認他的分頁還開著。', true); unlock(); } }, 10000);
  });
  peer.on('error', (e) => { setStatus(net.myId && opened ? 'room-status' : 'entry-status', peerErrorText(e), true); if (!opened) unlock(); });
  // 配對伺服器沒回應時 open 永遠不會來，上面那支 10 秒計時器也不會啟動，所以外面再放一支
  setTimeout(() => {
    if (!net.myId && net.peer === peer && !peer.destroyed && !net.rejected) {
      peer.destroy();
      setStatus('entry-status', '配對伺服器沒有回應。過幾秒再按一次「加入」。', true);
      unlock();
    }
  }, 15000);
}

export function hostGone() {
  if (net.rejected) return; // 被拒絕時已經顯示原因了，別蓋掉
  if (net.peer) net.peer.destroy();
  showLobbyEntry();
  setStatus('entry-status', '房主離開了，這間房關掉了。', true);
}

// 統一的「送出我的操作」：房主直接交給自己的遊戲世界，其他人送給房主
export function send(msg) {
  if (net.isHost) host.onMsg(net.myId, msg);
  else if (net.hostConn && net.hostConn.open) net.hostConn.send(msg);
}

// 房主廣播給所有人（包含自己的畫面）
export function broadcast(msg) {
  for (const c of net.conns.values()) if (c.open) c.send(msg);
  onHostMsg(msg);
}

// 朋友端的心跳：每 2 秒跟房主說一聲「我還在」；房主 10 秒沒消息就當他離開了
export function startHeartbeat() {
  setInterval(() => {
    if (net.isHost || !net.hostConn || !view.lastHostMsg) return;
    if (net.hostConn.open) net.hostConn.send({ t: 'ping' });
    if (performance.now() - view.lastHostMsg > 10000) { view.lastHostMsg = 0; hostGone(); }
  }, 2000);
}
