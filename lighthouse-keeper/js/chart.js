// 看海圖的人桌上那張紙：用 2D canvas 畫好，再貼到 3D 書桌上的紙張。
// 不會動的東西（紙、海岸、暗礁、格線）每夜只畫一次放在 base；會動的（光、船）每幀疊上去。
import { W, H, LH, HARBOR, SHORE_Y, BAY_HALF, SECTOR_NAMES, beamHalf, seeded } from './config.js';
import { view } from './state.js';

const K = 1.25;                         // 紙張解析度：海圖座標 × 1.25
export const chartCanvas = document.createElement('canvas');
chartCanvas.width = W * K; chartCanvas.height = H * K;
const ctx = chartCanvas.getContext('2d');
const base = document.createElement('canvas');
base.width = chartCanvas.width; base.height = chartCanvas.height;

const INK = '#27314a', INK_SOFT = 'rgba(39,49,74,.35)', RED = '#a8382f', GOLD = '#c98a1c';
const FONT = '-apple-system,"Noto Serif TC","Songti TC",serif';

// 暗礁形狀：用房主給的 seed 算，大家看到的礁長得一樣（3D 那邊也用同一份）
export function rockOutline(r, n = 11) {
  const rnd = seeded(r.seed || 1);
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2, k = 0.72 + rnd() * 0.45;
    return [r.x + Math.cos(a) * r.r * k, r.y + Math.sin(a) * r.r * k];
  });
}

function poly(c, pts) { c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); }

// 海岸線（中間留港口缺口），3D 陸地也照這條線蓋
export function coastPoints(x0 = 0, x1 = W) {
  const pts = [];
  for (let x = x0; x <= HARBOR.x - BAY_HALF; x += 20) pts.push([x, SHORE_Y + 4 + Math.sin(x * 0.05) * 5]);
  pts.push([HARBOR.x - BAY_HALF, SHORE_Y], [HARBOR.x - BAY_HALF + 10, H - 6], [HARBOR.x + BAY_HALF - 10, H - 6], [HARBOR.x + BAY_HALF, SHORE_Y]);
  for (let x = HARBOR.x + BAY_HALF + 20; x <= x1; x += 20) pts.push([x, SHORE_Y + 4 + Math.sin(x * 0.05) * 5]);
  return pts;
}

// 每夜一次：紙、格線、等深線、海岸、暗礁、分區線、圖例
export function buildChartBase(rocks) {
  const c = base.getContext('2d');
  c.setTransform(K, 0, 0, K, 0, 0);
  // 紙
  c.fillStyle = '#e8dcbc'; c.fillRect(0, 0, W, H);
  const rnd = seeded(7);
  for (let i = 0; i < 2600; i++) { c.fillStyle = `rgba(120,95,50,${rnd() * 0.06})`; c.fillRect(rnd() * W, rnd() * H, 1.4, 1.4); }
  const v = c.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, W * 0.75);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(110,80,30,.28)');
  c.fillStyle = v; c.fillRect(0, 0, W, H);
  // 摺痕
  c.strokeStyle = 'rgba(90,70,30,.12)'; c.lineWidth = 2;
  [[W / 2, 0, W / 2, H], [0, H / 2, W, H / 2]].forEach(([a, b, d, e]) => { c.beginPath(); c.moveTo(a, b); c.lineTo(d, e); c.stroke(); });
  // 經緯格線
  c.strokeStyle = 'rgba(39,49,74,.08)'; c.lineWidth = 1;
  for (let x = 0; x <= W; x += 100) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
  for (let y = 0; y <= H; y += 100) { c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
  // 等深線：繞著每顆礁畫兩圈淡淡的線，像真的海圖
  c.strokeStyle = 'rgba(39,70,110,.16)'; c.lineWidth = 1;
  for (const r of rocks) for (const k of [1.9, 2.8]) {
    poly(c, rockOutline({ ...r, r: r.r * k }, 16)); c.stroke();
  }
  // 陸地
  c.beginPath(); c.moveTo(0, H);
  coastPoints().forEach(([x, y]) => c.lineTo(x, y));
  c.lineTo(W, H); c.closePath();
  c.fillStyle = '#cdb88a'; c.fill();
  c.save(); c.clip();
  c.strokeStyle = 'rgba(90,65,30,.25)'; c.lineWidth = 1;
  for (let x = -50; x < W + 50; x += 7) { c.beginPath(); c.moveTo(x, SHORE_Y - 10); c.lineTo(x + 50, H); c.stroke(); }
  c.restore();
  c.strokeStyle = INK; c.lineWidth = 1.8;
  c.beginPath(); coastPoints().forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke();
  // 暗礁：危險圈＋紅色塊＋十字記號
  for (const r of rocks) {
    c.setLineDash([3, 5]); c.strokeStyle = 'rgba(168,56,47,.6)'; c.lineWidth = 1.4;
    c.beginPath(); c.arc(r.x, r.y, r.r + 12, 0, Math.PI * 2); c.stroke(); c.setLineDash([]);
    poly(c, rockOutline(r)); c.fillStyle = 'rgba(168,56,47,.55)'; c.fill();
    c.strokeStyle = RED; c.lineWidth = 2; c.stroke();
    c.strokeStyle = '#5a1d18'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(r.x - 6, r.y); c.lineTo(r.x + 6, r.y); c.moveTo(r.x, r.y - 6); c.lineTo(r.x, r.y + 6); c.stroke();
  }
  // 敲鐘分區（大家講話的共同語言）
  c.setLineDash([8, 10]); c.strokeStyle = INK_SOFT; c.lineWidth = 1.2;
  [1, 2].forEach((i) => { c.beginPath(); c.moveTo((i * W) / 3, 44); c.lineTo((i * W) / 3, SHORE_Y - 12); c.stroke(); });
  c.setLineDash([]);
  c.fillStyle = 'rgba(39,49,74,.7)'; c.font = `500 22px ${FONT}`; c.textAlign = 'center';
  SECTOR_NAMES.forEach((n, i) => c.fillText(`${n}區`, (i + 0.5) * (W / 3), 32));
  // 指北針（右上）
  c.save(); c.translate(W - 60, 90); c.strokeStyle = INK; c.fillStyle = INK; c.lineWidth = 1.2;
  c.beginPath(); c.arc(0, 0, 26, 0, Math.PI * 2); c.stroke();
  c.beginPath(); c.moveTo(0, -34); c.lineTo(6, 0); c.lineTo(0, 34); c.lineTo(-6, 0); c.closePath(); c.stroke();
  c.beginPath(); c.moveTo(0, -34); c.lineTo(6, 0); c.lineTo(-6, 0); c.closePath(); c.fill();
  c.font = `500 14px ${FONT}`; c.fillText('北', 0, -40); c.restore();
  // 標題框（左下陸地上）
  c.fillStyle = INK; c.font = `600 22px ${FONT}`; c.textAlign = 'left';
  c.fillText('北灣海圖', 26, H - 18);
  // 燈塔記號：星芒
  c.save(); c.translate(LH.x, LH.y - 4); c.fillStyle = INK;
  for (let i = 0; i < 8; i++) { c.rotate(Math.PI / 4); c.beginPath(); c.moveTo(0, 0); c.lineTo(2, 0); c.lineTo(0, i % 2 ? 9 : 14); c.lineTo(-2, 0); c.fill(); }
  c.restore();
}

// 三種船的圖示：漁船小三角、貨輪長方塊、快艇細箭頭（尖端是船頭）
function shipGlyph(c, type) {
  c.beginPath();
  if (type === 1) { c.moveTo(18, 0); c.lineTo(10, -7); c.lineTo(-16, -7); c.lineTo(-16, 7); c.lineTo(10, 7); }
  else if (type === 2) { c.moveTo(15, 0); c.lineTo(-10, -5); c.lineTo(-6, 0); c.lineTo(-10, 5); }
  else { c.moveTo(13, 0); c.lineTo(-9, -7); c.lineTo(-5, 0); c.lineTo(-9, 7); }
  c.closePath();
}

// 每幀：底圖＋光束＋船
export function drawChart(t, fx) {
  const S = view.S;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(base, 0, 0);
  ctx.setTransform(K, 0, 0, K, 0, 0);
  if (!S) return;
  const aim = view.localAim, range = S.range || 0, power = S.power || 0, half = beamHalf(S.up);
  // 光能到的最遠距離
  ctx.strokeStyle = 'rgba(201,138,28,.55)'; ctx.setLineDash([5, 8]); ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(LH.x, LH.y, range, Math.PI, 2 * Math.PI); ctx.stroke(); ctx.setLineDash([]);
  // 光束
  if (power > 0) {
    ctx.beginPath(); ctx.moveTo(LH.x, LH.y); ctx.arc(LH.x, LH.y, range, -aim - half, -aim + half); ctx.closePath();
    const g = ctx.createRadialGradient(LH.x, LH.y, 0, LH.x, LH.y, range);
    g.addColorStop(0, 'rgba(240,170,40,.5)'); g.addColorStop(1, 'rgba(240,170,40,.12)');
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = 'rgba(201,138,28,.85)'; ctx.lineWidth = 1.5; ctx.stroke();
  }
  // 鐘聲：那一區暈一下
  for (const f of fx) {
    if (f.k !== 'ring') continue;
    const a = Math.max(0, 1 - f.t / 1.6);
    ctx.fillStyle = `rgba(60,110,170,${0.16 * a})`; ctx.fillRect((f.s * W) / 3, 0, W / 3, SHORE_Y);
  }
  // 船：虛線是照現在的方向會漂去哪
  for (const [id, , , , lit, anchored, type] of (S.ships || [])) {
    const d = view.disp.get(id); if (!d) continue;
    ctx.strokeStyle = 'rgba(39,49,74,.45)'; ctx.setLineDash([3, 6]); ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(d.x + Math.cos(d.a) * 110, d.y + Math.sin(d.a) * 110); ctx.stroke(); ctx.setLineDash([]);
    ctx.save(); ctx.translate(d.x, d.y); ctx.rotate(d.a);
    shipGlyph(ctx, type || 0);
    ctx.fillStyle = lit ? GOLD : INK; ctx.fill();
    if (lit) { ctx.strokeStyle = '#7a4d05'; ctx.lineWidth = 1.5; ctx.stroke(); }
    ctx.restore();
    if (anchored) { ctx.strokeStyle = 'rgba(60,110,170,.9)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(d.x, d.y, 20, 0, Math.PI * 2); ctx.stroke(); }
  }
  if (S.surge) {
    ctx.fillStyle = 'rgba(70,80,100,.75)'; ctx.font = `500 20px ${FONT}`; ctx.textAlign = 'center';
    ctx.fillText('濃霧中，光照不遠', W / 2, 64);
  }
}

// 圖例用的小圖示（面板上），跟海圖上的長一樣
export function shipGlyphSVG(type) {
  const p = type === 1 ? 'M18 0 L10 -7 L-16 -7 L-16 7 L10 7 Z' : type === 2 ? 'M15 0 L-10 -5 L-6 0 L-10 5 Z' : 'M13 0 L-9 -7 L-5 0 L-9 7 Z';
  return `<svg viewBox="-20 -10 40 20" width="30" height="15" aria-hidden="true"><path d="${p}" fill="currentColor"/></svg>`;
}
