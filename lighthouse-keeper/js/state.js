// 兩個共用的狀態盒子：net 管連線，view 管「我這台電腦畫面上看到什麼」。
// 放在獨立檔，各檔都 import 這裡，就不會互相繞圈。

export const net = {
  ch: null,           // 這間房的 Supabase 頻道
  live: false,        // 頻道現在連著嗎（斷線重接中是 false）
  isHost: false, myId: null, code: null,
  conns: new Map(),   // 房主用：每個朋友的 { lastSeen, close }
  accepted: false,    // 朋友用：房主已經把我放進名單了嗎
  rejected: false,
};

export const view = {
  roster: [], hostId: null,
  S: null,               // 房主最新送來的世界現況
  rocks: [],
  rocksKey: '', // 這一夜礁石的指紋：房主補送同一份時不重設畫面
  disp: new Map(),       // 船的顯示位置（平滑過的，不會一卡一卡）
  localAim: Math.PI / 2, // 畫面上燈的角度
  mouseAim: Math.PI / 2, // 掌燈的人滑鼠指的角度（燈會慢慢轉過去）
  phase: 'lobby',
  myRoles: [],
  lastHostMsg: 0,
};

export const has = (r) => view.myRoles.includes(r);
