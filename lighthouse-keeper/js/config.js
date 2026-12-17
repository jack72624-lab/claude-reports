// 遊戲規則的數字和共用小工具。房主算世界、每個人畫畫面都用這一份，改難度改這裡。

// ---------- 世界座標（固定 1200x800 的「海圖座標」，3D 和海圖都從這裡換算） ----------
export const W = 1200, H = 800;
export const LH = { x: 600, y: 784 };        // 燈塔燈室：光從這裡射出
export const HARBOR = { x: 600, y: 742 };    // 港口入口：船進到這個圈內算平安靠岸
export const HARBOR_R = 44;
export const SHORE_Y = 752;                  // 海岸線：船往下超過這條、又不在港口缺口 → 撞岸
export const BAY_HALF = 62;                  // 港口缺口半寬
export const AIM_MIN = 0.18, AIM_MAX = Math.PI - 0.18;  // 燈能轉的範圍（弧度，0 = 正右、π = 正左）
export const LAMP_TURN = 1.25;               // 燈每秒最多轉幾弧度。轉太快就不用溝通了
export const BEAM_HALF = 0.15;               // 光束半角
export const BASE_RANGE = 620;               // 電力 1、沒霧時光能照多遠
export const PREFIX = 'lighthouse-keeper-coop-'; // Supabase 頻道名前綴＋房號，避免跟別人撞名
// Supabase 專案（Jack 12-17 開的免費專案）。publishable key 本來就是給瀏覽器用的公開 key，可以放公開網頁；
// secret／service_role key 絕對不能放這裡
export const SB_URL = 'https://fhvlfoeudwwsrqpksttx.supabase.co';
export const SB_KEY = 'sb_publishable_Qe_AV7bbDGGleNTD0PPFlg_8EERNMOI';
export const MAX_WRECK = 3;

export const ROLE_INFO = {
  chart:  { name: '海圖',  tip: '桌上這張海圖看得到全部的船和暗礁，但你什麼都不能動。用嘴巴指揮大家：哪艘船可以照、哪一區快撞了。' },
  lamp:   { name: '掌燈',  tip: '你站在燈室裡。滑鼠往左移燈就往左轉，往右就往右，轉到底要一點時間。被光照到的船會轉向港口；但船和港口中間有礁時，照了反而會撞上去，先問看海圖的人。' },
  engine: { name: '機房',  tip: '顧好油量和溫度。空白鍵搖幫浦，指針在綠區按下加最多油。按住 V 洩壓降溫（燈變暗一半），按住 B 加壓照更遠（吃油、升溫快）。溫度滿了燈會熄 6 秒。保險絲燒掉時，問隊友求救碼，照順序按 7 8 9 0。' },
  bell:   { name: '霧鐘',  tip: '按 1 2 3 敲左、中、右區的鐘，那一區的船會停 4 秒。快撞礁、或還不能照的時候用。畫面上的藍色波紋是霧笛聲，船大概在那附近。' },
};
export const ROLE_ORDER = ['chart', 'lamp', 'engine', 'bell'];

// 人數 → 每個人負責哪些工作。兼職的搭配刻意讓「看得到的人」和「動手的人」分開，才逼得大家講話。
export function rolesFor(n) {
  if (n <= 1) return [['chart', 'lamp', 'engine', 'bell']];       // 單人試玩：全包
  if (n === 2) return [['chart', 'engine'], ['lamp', 'bell']];
  if (n === 3) return [['chart'], ['lamp', 'bell'], ['engine']];
  return [['chart'], ['lamp'], ['engine'], ['bell']];
}

// 三種船。drift 沒人管時的速度、lit 被照到時的速度、turn 每秒最多轉幾弧度、r 碰撞半徑、value 救回來換幾點
export const SHIP_TYPES = [
  { key: 'fish',  name: '漁船', drift: 13, lit: 24, turn: 0.75, r: 9,  value: 1 },
  { key: 'cargo', name: '貨輪', drift: 9,  lit: 17, turn: 0.3,  r: 14, value: 2 },  // 很大、轉很慢，要照很久
  { key: 'speed', name: '快艇', drift: 21, lit: 33, turn: 1.1,  r: 8,  value: 1 },  // 很快，沒人管時會亂轉
];

// 三個夜晚的難度。types 是這一夜會出的船（0 漁船、1 貨輪、2 快艇），出場順序會打亂
export const NIGHTS = [
  { name: '第一夜', sub: '風平浪靜。先熟悉彼此的工作。', dur: 120, rocks: 6, faultEvery: 0, surgeEvery: 0,
    types: [0, 0, 0, 0, 1] },
  { name: '第二夜', sub: '霧開始變濃，機房也不太穩。', dur: 150, rocks: 9, faultEvery: 45, surgeEvery: 50,
    types: [0, 0, 0, 0, 1, 1, 2] },
  { name: '第三夜', sub: '暴風夜。撐過今晚就天亮了。', dur: 180, rocks: 12, faultEvery: 34, surgeEvery: 38,
    types: [0, 0, 0, 0, 0, 1, 1, 1, 2, 2] },
];

// 兩夜之間能買的升級。整局有效，回大廳重來才清掉
export const UPGRADES = [
  { key: 'lamp',  name: '更亮的燈',  cost: 3, desc: '光照遠 20%' },
  { key: 'wide',  name: '寬光束',    cost: 3, desc: '光束寬 35%' },
  { key: 'gear',  name: '快轉齒輪',  cost: 2, desc: '燈轉快 40%' },
  { key: 'cool',  name: '自動冷卻',  cost: 2, desc: '升溫慢 35%' },
  { key: 'tank',  name: '大油箱',    cost: 2, desc: '耗油少 30%，幫浦多加油' },
  { key: 'bell2', name: '第二口鐘',  cost: 3, desc: '鐘冷卻 7 秒變 4 秒' },
];
// 升級帶來的數字變化：房主算世界、畫面畫光束都要用同一份
export const beamHalf = (up) => BEAM_HALF * (up && up.wide ? 1.35 : 1);
export const rangeMul = (up) => (up && up.lamp ? 1.2 : 1);
export const lampTurn = (up) => LAMP_TURN * (up && up.gear ? 1.4 : 1);
export const bellCdMax = (up) => (up && up.bell2 ? 4 : 7);

export const SHAPES = ['圓', '三角', '方', '菱'];
export function shapeSVG(i, color) {
  const c = color || 'currentColor';
  const p = [
    `<circle cx="22" cy="22" r="14" fill="none" stroke="${c}" stroke-width="3"/>`,
    `<path d="M22 7 L37 34 L7 34 Z" fill="none" stroke="${c}" stroke-width="3" stroke-linejoin="round"/>`,
    `<rect x="9" y="9" width="26" height="26" fill="none" stroke="${c}" stroke-width="3"/>`,
    `<path d="M22 5 L39 22 L22 39 L5 22 Z" fill="none" stroke="${c}" stroke-width="3" stroke-linejoin="round"/>`,
  ][i];
  return `<svg viewBox="0 0 44 44" aria-hidden="true">${p}</svg>`;
}

export const $ = (id) => document.getElementById(id);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const rand = (a, b) => a + Math.random() * (b - a);
export const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
// 從燈塔看過去的角度（0 = 正右，往上為正）
export const angleFromLH = (x, y) => Math.atan2(LH.y - y, x - LH.x);
export const fmtTime = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export const escapeHTML = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const sectorOf = (x) => (x < W / 3 ? 0 : x < (2 * W) / 3 ? 1 : 2);
export const SECTOR_NAMES = ['左', '中', '右'];

// 隨機撒暗礁：避開港口附近、出船的最上面、彼此不要黏在一起
export function makeRocks(n) {
  const rocks = [];
  let tries = 0;
  while (rocks.length < n && tries++ < 2000) {
    const r = { x: rand(70, W - 70), y: rand(150, 640), r: rand(16, 32), seed: (Math.random() * 1e6) | 0 };
    if (Math.hypot(r.x - HARBOR.x, r.y - HARBOR.y) < 150) continue;
    if (rocks.some((o) => Math.hypot(o.x - r.x, o.y - r.y) < o.r + r.r + 70)) continue;
    r.x = Math.round(r.x); r.y = Math.round(r.y); r.r = Math.round(r.r);
    rocks.push(r);
  }
  return rocks;
}

// 用 seed 算出固定的亂數，大家拿同一個 seed 就長得一樣（暗礁形狀用）
export function seeded(seed) {
  let s = (seed % 2147483646) + 1;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}
