// 3D 畫面：一片會起伏的夜海、燈塔、真的光柱、三種船、暗礁，加上四種鏡頭。
//   大廳   → 鏡頭低低浮在海上、回頭看燈塔（燈塔在右、左邊留給表單），光自己掃
//   海圖   → 另一個小場景：書桌上攤著一張海圖（chart.js 畫的）
//   掌燈   → 第一人稱，站在燈室裡往外看
//   機房／霧鐘 → 燈塔斜後方往海上看
// 遊戲規則一律在海圖座標（1200x800）算，這裡只負責把它換成 3D 畫出來：1 海圖像素 = 0.1 單位。
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { W, H, HARBOR, BAY_HALF, AIM_MIN, AIM_MAX, BASE_RANGE, beamHalf, clamp, rand, seeded, makeRocks } from './config.js';
import { view, has } from './state.js';
import { chartCanvas, buildChartBase, drawChart, coastPoints } from './chart.js';

const U = 0.1;
const X = (x) => (x - W / 2) * U;     // 海圖 x → 3D X
const Z = (y) => (y - H / 2) * U;     // 海圖 y → 3D Z（往下＝往鏡頭這邊）
const LAND_Y = 1.8;                   // 陸地高度
const LZ = 41;                        // 燈塔在 3D 的 Z
const LAMP_Y = LAND_Y + 9.85;         // 燈的高度

// 海浪：幾個正弦波疊起來。海面和船的上下晃都用這一個函式，船才會「浮在」浪上
function waveY(x, z, t) {
  return 0.3 * Math.sin(x * 0.21 + t * 0.9) + 0.22 * Math.sin(z * 0.17 - t * 0.7 + x * 0.05) + 0.11 * Math.sin((x + z) * 0.37 + t * 1.6);
}

let renderer, composer, renderPass, bloom;
let scene, desk, camTower, camLamp, camDesk, sky;
let sea, seaBase, spotFar, spotNear, beam, lampGlass, lampCore, lampPoint, harborLight;
let rockGroup, paper, chartTex, labelsEl, frameRig, galleryRail;
const ships = new Map();              // 船的 3D 物件，key 是船 id
let particles, pData = [], ringsBell = [], ringsHint = [];
let shake = 0, harborFlash = 0;
let lobbyMode = true;

/* ===================================================================== 建場景 */
export function initScene(canvas) {
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch (e) { return false; }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x070c18);
  scene.fog = new THREE.FogExp2(0x070c18, 0.014);

  camTower = new THREE.PerspectiveCamera(42, 1, 0.1, 900);
  camLamp = new THREE.PerspectiveCamera(60, 1, 0.05, 900);
  camLamp.rotation.order = 'YXZ';
  scene.add(camLamp); // 第一人稱鏡頭身上掛了窗框，要加進場景才畫得到

  buildSky();
  buildSea();
  buildLand();
  buildLighthouse();
  buildHarbor();
  buildBeam();
  buildBuoys();
  buildLampRoomFrame();
  buildFx();
  rockGroup = new THREE.Group(); scene.add(rockGroup);
  setRocks(makeRocks(7)); // 大廳背景先放幾顆裝飾用的礁

  // 幾乎看不見的環境光：沒被照到的船要藏在黑暗裡，不然掌燈的人不用問海圖就看得到
  scene.add(new THREE.HemisphereLight(0x2a3a58, 0x06080c, 0.6));
  // 霧後面的月光：很淡，讓浪的形狀和燈塔輪廓看得出來，但船沒照到時還是一團黑影。
  // 從玩家背後左上方打過來：放在月亮那個方向（正前方）的話，海面會把光反射進鏡頭，左半邊變成一大片刺眼白光
  const moon = new THREE.DirectionalLight(0x9db4e0, 0.4);
  moon.position.set(-90, 120, 160);
  scene.add(moon);

  buildDesk();

  composer = new EffectComposer(renderer);
  renderPass = new RenderPass(scene, camTower);
  bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.75, 0.55, 0.7);
  composer.addPass(renderPass);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  labelsEl = document.getElementById('labels');
  new ResizeObserver(() => resize(canvas)).observe(canvas);
  resize(canvas);
  return true;
}

function resize(canvas) {
  const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  for (const c of [camTower, camLamp, camDesk]) { c.aspect = w / h; c.updateProjectionMatrix(); }
  fitDeskCamera();
}

function buildSky() {
  // 天空：地平線附近霧藍、往上變黑
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { top: { value: new THREE.Color(0x02040a) }, bottom: { value: new THREE.Color(0x0b1528) } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float k = smoothstep(-0.05, 0.45, vP.y); gl_FragColor = vec4(mix(bottom, top, k), 1.0); }',
  });
  sky = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), mat);
  scene.add(sky);
  // 霧後面的月亮：一團淡淡的光
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(200,215,255,.55)'); gr.addColorStop(0.25, 'rgba(150,170,220,.18)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), fog: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  moon.position.set(-170, 70, -330); moon.scale.set(100, 100, 1); // 160 在掌燈視角（廣角）大到蓋住左上角
  scene.add(moon);
}

function buildSea() {
  const geo = new THREE.PlaneGeometry(380, 280, 150, 110);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0, -55);
  seaBase = Float32Array.from(geo.attributes.position.array);
  // flatShading：每個小三角形一個面，燈打上去會一閃一閃，像真的浪
  // 顏色不能太黑、金屬感要低：海面「被燈照到會亮」靠的是漫射，原本 0x0d2742＋metalness 0.25 時燈打上去幾乎看不出來
  sea = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x1a3a5c, roughness: 0.5, metalness: 0.08, flatShading: true }));
  sea.frustumCulled = false;
  scene.add(sea);
}

function buildLand() {
  // 照海圖那條海岸線蓋陸地，往左右延伸到看不到的地方
  const shape = new THREE.Shape();
  shape.moveTo(X(-1600), -Z(1600));
  coastPoints(-1600, 2800).forEach(([x, y]) => shape.lineTo(X(x), -Z(y)));
  shape.lineTo(X(2800), -Z(1600));
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 3.2, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, LAND_Y - 3.2, 0);
  scene.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x232833, roughness: 0.95, flatShading: true })));
  // 岸邊幾顆大石頭，讓海岸線不要太平
  const rnd = seeded(42), mat = new THREE.MeshStandardMaterial({ color: 0x2b303b, roughness: 1, flatShading: true });
  for (let i = 0; i < 26; i++) {
    const x = rand(-80, 80); if (Math.abs(x) < 9) continue;
    const s = 0.8 + rnd() * 1.6;
    const m = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), mat);
    m.position.set(x, LAND_Y - 0.6 + rnd() * 0.5, Z(752) + 0.5 + rnd() * 2.5);
    m.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
    scene.add(m);
  }
}

function buildLighthouse() {
  const g = new THREE.Group();
  g.position.set(0, LAND_Y, LZ);
  // 紅白相間的塔身，越往上越細
  const n = 6, hseg = 1.5;
  for (let i = 0; i < n; i++) {
    const rb = 1.5 - (0.45 * i) / n, rt = 1.5 - (0.45 * (i + 1)) / n;
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, hseg, 28),
      new THREE.MeshStandardMaterial({ color: i % 2 ? 0x8f2c27 : 0xe4ddcc, roughness: 0.8 }));
    m.position.y = hseg / 2 + i * hseg;
    g.add(m);
  }
  const dark = new THREE.MeshStandardMaterial({ color: 0x23262d, roughness: 0.6, metalness: 0.4 });
  const gallery = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.22, 28), dark); gallery.position.y = 9.1; g.add(gallery);
  // 陽台欄杆：第一人稱時藏起來（鏡頭離它太近，一根柱子會剛好擋在正前方；窗框自己有欄杆）
  galleryRail = new THREE.Group(); g.add(galleryRail);
  const rail = new THREE.Mesh(new THREE.TorusGeometry(1.55, 0.04, 6, 40), dark); rail.rotation.x = Math.PI / 2; rail.position.y = 9.7; galleryRail.add(rail);
  for (let i = 0; i < 12; i++) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.6, 4), dark);
    const a = (i / 12) * Math.PI * 2; p.position.set(Math.cos(a) * 1.55, 9.4, Math.sin(a) * 1.55); galleryRail.add(p);
  }
  // 燈室玻璃（第一人稱時會藏起來，因為鏡頭就在裡面）
  lampGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 1.3, 20, 1, true),
    new THREE.MeshStandardMaterial({ color: 0x1a1a1a, emissive: 0xffc77a, emissiveIntensity: 1.6, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
  lampGlass.position.y = 9.9; g.add(lampGlass);
  lampCore = new THREE.Mesh(new THREE.SphereGeometry(0.42, 20, 12), new THREE.MeshBasicMaterial({ color: 0xfff1cc }));
  lampCore.position.y = 9.85; g.add(lampCore);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(1.05, 0.95, 20), new THREE.MeshStandardMaterial({ color: 0x5e201c, roughness: 0.7 }));
  cap.position.y = 11.03; g.add(cap);
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), dark); tip.position.y = 11.6; g.add(tip);
  scene.add(g);
  // 燈室自己的暖光：照亮塔頂、小屋、附近的地，不會照到海上的船
  lampPoint = new THREE.PointLight(0xffc477, 6, 20, 1);
  lampPoint.position.set(0, LAMP_Y, LZ);
  scene.add(lampPoint);

  // 守燈人的小屋，窗戶亮著
  const house = new THREE.Group(); house.position.set(5.2, LAND_Y, LZ + 1.8);
  const body = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.1, 2.8), new THREE.MeshStandardMaterial({ color: 0xa9a291, roughness: 0.9 }));
  body.position.y = 1.05; house.add(body);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(2.6, 1.3, 4), new THREE.MeshStandardMaterial({ color: 0x4f2622, roughness: 0.9, flatShading: true }));
  roof.position.y = 2.75; roof.rotation.y = Math.PI / 4; roof.scale.set(1, 1, 0.82); house.add(roof);
  const win = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), new THREE.MeshBasicMaterial({ color: 0xffb45a }));
  win.position.set(-0.7, 1.2, -1.41); win.rotation.y = Math.PI; house.add(win);
  const win2 = win.clone(); win2.position.x = 0.7; house.add(win2);
  scene.add(house);
}

function buildHarbor() {
  const wood = new THREE.MeshStandardMaterial({ color: 0x4a3628, roughness: 0.9 });
  const postMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2a });
  const bulb = new THREE.MeshBasicMaterial({ color: 0xffd08a });
  for (const s of [-1, 1]) {
    const px = s * (BAY_HALF - 6) * U;
    const pier = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.5, 4.5), wood);
    pier.position.set(px, 0.55, Z(HARBOR.y) + 1.8); scene.add(pier);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2, 6), postMat);
    post.position.set(px, 1.8, Z(HARBOR.y) - 0.3); scene.add(post);
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), bulb);
    b.position.set(px, 2.85, Z(HARBOR.y) - 0.3); scene.add(b);
  }
  // 港口的暖光：船平安進港時會閃一下
  harborLight = new THREE.PointLight(0xffc07a, 5, 16, 1.2);
  harborLight.position.set(0, 2.8, Z(HARBOR.y) + 0.5);
  scene.add(harborLight);
}

function buildBeam() {
  // 兩盞聚光燈沿同一個方向：一盞打遠、一盞打近，海面上整條光帶都亮
  spotFar = new THREE.SpotLight(0xffe2b0, 0, 0, 0.17, 0.45, 0);
  spotNear = new THREE.SpotLight(0xffe2b0, 0, 0, 0.2, 0.5, 0);
  for (const s of [spotFar, spotNear]) { s.position.set(0, LAMP_Y, LZ); scene.add(s, s.target); }
  // 看得到的光柱：一個圓錐，越遠越淡、邊緣越淡，用加法混色疊在畫面上
  const geo = new THREE.CylinderGeometry(0.02, 1, 1, 40, 1, true);
  geo.translate(0, -0.5, 0);
  geo.rotateX(-Math.PI / 2); // 變成從原點往 +Z 延伸 0..1
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color(0xffd79a) }, uOpacity: { value: 0.5 } },
    vertexShader: `varying float vZ; varying vec3 vN; varying vec3 vV;
      void main(){ vZ = position.z; vec4 mv = modelViewMatrix * vec4(position,1.0); vV = -mv.xyz; vN = normalMatrix * normal; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uColor; uniform float uOpacity; varying float vZ; varying vec3 vN; varying vec3 vV;
      void main(){ // 留 0.4 的底：從光柱正後方看（掌燈、機房視角）側面幾乎跟視線平行，只靠朝向的話整條光柱會隱形
        float edge = 0.4 + 0.6 * pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
        float fall = pow(1.0 - clamp(vZ, 0.0, 1.0), 1.4);
        gl_FragColor = vec4(uColor * edge * fall * uOpacity, 1.0); }`,
  });
  beam = new THREE.Mesh(geo, mat);
  beam.frustumCulled = false;
  scene.add(beam);
}

function buildBuoys() {
  // 分區線上的浮標：一閃一閃的紅燈，掌燈的人靠它知道自己在照哪一區
  const body = new THREE.MeshStandardMaterial({ color: 0xb8433a, roughness: 0.7 });
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xff6a55 });
  view._buoyLights = [];
  for (const bx of [W / 3, (2 * W) / 3]) for (const by of [180, 380, 580]) {
    const g = new THREE.Group(); g.position.set(X(bx), 0, Z(by));
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.45, 1, 8), body); b.position.y = 0.4; g.add(b);
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), lightMat); l.position.y = 1.05; g.add(l);
    g.userData.phase = by * 0.01 + bx * 0.003;
    g.userData.light = l;
    scene.add(g); view._buoyLights.push(g);
  }
}

function buildLampRoomFrame() {
  // 第一人稱時，燈室窗框和欄杆掛在鏡頭上，跟著轉
  frameRig = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: 0x1b1d22, roughness: 0.5, metalness: 0.6 });
  for (const x of [-1.05, 1.05]) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.06, 3, 0.06), m); b.position.set(x, 0, -1.3); frameRig.add(b); }
  const rail = new THREE.Mesh(new THREE.BoxGeometry(4, 0.05, 0.05), m); rail.position.set(0, -0.6, -1.3); frameRig.add(rail);
  const rail2 = rail.clone(); rail2.position.y = -0.95; frameRig.add(rail2);
  const warm = new THREE.PointLight(0xffb866, 2.2, 3.5, 1); warm.position.set(0, -0.2, 0.3); frameRig.add(warm);
  frameRig.visible = false;
  camLamp.add(frameRig);
}

function buildFx() {
  // 火花／浪花粒子
  const N = 420;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  particles = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.45, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  particles.frustumCulled = false;
  scene.add(particles);
  pData = Array.from({ length: N }, () => ({ life: 0 }));
  // 鐘聲：從岸邊往外擴散的半圓
  for (let i = 0; i < 3; i++) {
    const r = new THREE.Mesh(new THREE.RingGeometry(0.965, 1, 80, 1, 0, Math.PI),
      new THREE.MeshBasicMaterial({ color: 0xffd28a, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    r.rotation.x = -Math.PI / 2; r.position.y = 0.6; r.visible = false; r.userData.t = 99;
    scene.add(r); ringsBell.push(r);
  }
  // 霧笛波紋（只有霧鐘的人看得到）
  for (let i = 0; i < 24; i++) {
    const r = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48),
      new THREE.MeshBasicMaterial({ color: 0xbcd6ff, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    r.rotation.x = -Math.PI / 2; r.position.y = 0.7; r.visible = false;
    scene.add(r); ringsHint.push(r);
  }
}

function buildDesk() {
  desk = new THREE.Scene();
  desk.background = new THREE.Color(0x070605);
  camDesk = new THREE.PerspectiveCamera(30, 1, 0.1, 400);
  // 木頭桌面：程式畫木紋
  const wc = document.createElement('canvas'); wc.width = 1024; wc.height = 512;
  const g = wc.getContext('2d'); g.fillStyle = '#3b2717'; g.fillRect(0, 0, 1024, 512);
  const rnd = seeded(11);
  for (let i = 0; i < 260; i++) {
    const y = rnd() * 512; g.strokeStyle = `rgba(${rnd() > 0.5 ? '20,10,4' : '90,60,35'},${0.08 + rnd() * 0.18})`; g.lineWidth = 1 + rnd() * 3;
    g.beginPath(); g.moveTo(0, y); for (let x = 0; x <= 1024; x += 32) g.lineTo(x, y + Math.sin(x * 0.01 + i) * 6); g.stroke();
  }
  const wood = new THREE.CanvasTexture(wc); wood.colorSpace = THREE.SRGBColorSpace; wood.wrapS = wood.wrapT = THREE.RepeatWrapping; wood.repeat.set(2, 2);
  const table = new THREE.Mesh(new THREE.PlaneGeometry(140, 90), new THREE.MeshStandardMaterial({ map: wood, roughness: 0.6 }));
  table.rotation.x = -Math.PI / 2; desk.add(table);
  // 紙：四角微微翹起
  const pg = new THREE.PlaneGeometry(30, 20, 40, 26);
  const pp = pg.attributes.position;
  for (let i = 0; i < pp.count; i++) {
    const x = pp.getX(i), y = pp.getY(i);
    pp.setZ(i, 0.35 * Math.pow(Math.abs(x) / 15, 4) * (0.6 + 0.4 * Math.abs(y) / 10) + 0.12 * Math.pow(Math.abs(y) / 10, 6));
  }
  pg.computeVertexNormals();
  pg.rotateX(-Math.PI / 2);
  chartTex = new THREE.CanvasTexture(chartCanvas);
  chartTex.colorSpace = THREE.SRGBColorSpace;
  chartTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  paper = new THREE.Mesh(pg, new THREE.MeshStandardMaterial({ map: chartTex, roughness: 0.95 }));
  paper.position.y = 0.05; desk.add(paper);
  // 桌上的小東西：黃銅羅盤、鉛筆、咖啡杯
  const brass = new THREE.MeshStandardMaterial({ color: 0xb48a3c, metalness: 0.85, roughness: 0.3 });
  const comp = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 0.45, 40), brass); comp.position.set(-19.5, 0.22, -7.5); desk.add(comp);
  const face = new THREE.Mesh(new THREE.CircleGeometry(1.7, 40), new THREE.MeshStandardMaterial({ color: 0xece3cc, roughness: 0.8 }));
  face.rotation.x = -Math.PI / 2; face.position.set(-19.5, 0.46, -7.5); desk.add(face);
  const needle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.05, 2.6), new THREE.MeshStandardMaterial({ color: 0x9b2f27 }));
  needle.position.set(-19.5, 0.5, -7.5); needle.rotation.y = 0.3; desk.add(needle);
  const pencil = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 8, 6), new THREE.MeshStandardMaterial({ color: 0xd9a23a, roughness: 0.6 }));
  pencil.rotation.z = Math.PI / 2; pencil.rotation.y = 0.5; pencil.position.set(19.5, 0.17, 6.5); desk.add(pencil);
  const mug = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.35, 2.8, 32), new THREE.MeshStandardMaterial({ color: 0xd8d1c2, roughness: 0.5 }));
  mug.position.set(20, 1.4, -6); desk.add(mug);
  const coffee = new THREE.Mesh(new THREE.CircleGeometry(1.35, 32), new THREE.MeshStandardMaterial({ color: 0x2a160b, roughness: 0.2 }));
  coffee.rotation.x = -Math.PI / 2; coffee.position.set(20, 2.6, -6); desk.add(coffee);
  // 光：一盞油燈的暖光＋房間的冷光
  const oil = new THREE.PointLight(0xffc988, 55, 0, 1); oil.position.set(12, 14, -12); desk.add(oil);
  desk.add(new THREE.HemisphereLight(0xc4cde4, 0x1c130b, 1.1));
}

function fitDeskCamera() {
  if (!camDesk) return;
  // 讓整張紙（加一點邊）剛好塞滿畫面；鏡頭稍微斜一點才看得出是桌上的紙
  const tilt = 0.2, needH = 23, needW = 34;
  const vf = THREE.MathUtils.degToRad(camDesk.fov) / 2;
  const dist = Math.max(needH / 2 / Math.tan(vf), needW / 2 / (Math.tan(vf) * camDesk.aspect));
  camDesk.position.set(0, dist * Math.cos(tilt), dist * Math.sin(tilt));
  camDesk.lookAt(0, 0, 0.3);
}

/* ===================================================================== 暗礁 */
export function setRocks(rocks) {
  for (const m of [...rockGroup.children]) { rockGroup.remove(m); m.geometry.dispose(); }
  const mat = new THREE.MeshStandardMaterial({ color: 0x5d606a, roughness: 0.85, flatShading: true });
  const foamMat = new THREE.MeshStandardMaterial({ color: 0xdfe8f2, roughness: 1, transparent: true, opacity: 0.55, depthWrite: false });
  for (const r of rocks) {
    const rnd = seeded(r.seed || 1);
    const p1 = rnd() * 6, p2 = rnd() * 6, p3 = rnd() * 6;
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const pos = geo.attributes.position;
    // 依方向算凹凸，重複的頂點會得到同樣的位移，表面不會裂開
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const k = 0.78 + 0.26 * Math.sin(x * 3 + p1) * Math.sin(y * 2.6 + p2) * Math.sin(z * 3.3 + p3) + 0.1 * Math.sin(x * 7 + z * 5 + p1);
      pos.setXYZ(i, x * k, y * k, z * k);
    }
    const R = r.r * U * 1.05, Hh = r.r * U * (0.9 + rnd() * 0.6);
    const m = new THREE.Mesh(geo, mat);
    m.scale.set(R, Hh, R); m.position.set(X(r.x), -0.25, Z(r.y)); m.rotation.y = rnd() * 6;
    rockGroup.add(m);
    const foam = new THREE.Mesh(new THREE.RingGeometry(R * 0.95, R * 1.35, 36), foamMat);
    foam.rotation.x = -Math.PI / 2; foam.position.set(X(r.x), 0.15, Z(r.y));
    rockGroup.add(foam);
  }
}

export function onNight(rocks) {
  setRocks(rocks);
  buildChartBase(rocks);
  for (const [, s] of ships) { scene.remove(s.g); scene.remove(s.ring); }
  ships.clear();
}

/* ===================================================================== 船 */
function hullGeo(len, beamW, hgt) {
  // 從上面看是「尾方頭尖」的船形，往下擠出高度
  const s = new THREE.Shape();
  s.moveTo(-len / 2, -beamW / 2); s.lineTo(len * 0.22, -beamW / 2); s.quadraticCurveTo(len * 0.45, -beamW * 0.3, len / 2, 0);
  s.quadraticCurveTo(len * 0.45, beamW * 0.3, len * 0.22, beamW / 2); s.lineTo(-len / 2, beamW / 2); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: hgt, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.08, bevelSegments: 1 });
  g.rotateX(Math.PI / 2);
  g.translate(0, hgt - 0.3, 0);
  return g;
}

function makeShip(type) {
  const g = new THREE.Group();
  g.rotation.order = 'YXZ';
  const mats = [];
  const M = (color, extra) => { const m = new THREE.MeshStandardMaterial({ color, roughness: 0.6, flatShading: true, ...extra }); mats.push(m); return m; };
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  const white = M(0xe8e6df);
  if (type === 1) {           // 貨輪：長、紅色船身、甲板上的貨櫃、船尾駕駛台
    add(hullGeo(5.8, 1.7, 1.0), M(0x7a2b25), 0, 0, 0);
    [[0x2d6a8a, 1.6], [0xc58a2a, 0.45], [0x3f7d4f, -0.7]].forEach(([c, x]) => add(new THREE.BoxGeometry(1.05, 0.65, 1.3), M(c), x, 1.05, 0));
    add(new THREE.BoxGeometry(1, 1.3, 1.4), white, -2.1, 1.35, 0);
    add(new THREE.CylinderGeometry(0.22, 0.25, 0.8, 10), M(0x1d1d1f), -2.5, 2.3, 0);
  } else if (type === 2) {    // 快艇：白、扁、尖
    add(hullGeo(3, 0.95, 0.5), white, 0, 0, 0);
    add(new THREE.BoxGeometry(0.6, 0.35, 0.8), M(0x1c2836, { metalness: 0.5, roughness: 0.2 }), 0.15, 0.55, 0);
    add(new THREE.BoxGeometry(2.2, 0.08, 0.98), M(0xb8433a), -0.3, 0.33, 0);
  } else {                    // 漁船：藍色船身、白色小船艙、桅杆
    add(hullGeo(3.3, 1.25, 0.8), M(0x2f5b7a), 0, 0, 0);
    add(new THREE.BoxGeometry(0.95, 0.75, 0.85), white, -0.55, 0.95, 0);
    add(new THREE.CylinderGeometry(0.05, 0.05, 2.2, 6), M(0x3a2c22), 0.5, 1.6, 0);
    add(new THREE.BoxGeometry(1.2, 0.05, 0.05), M(0x3a2c22), 0.2, 1.3, 0).rotation.z = 0.35;
  }
  // 敲鐘時的停船圈
  const ring = new THREE.Mesh(new THREE.RingGeometry(type === 1 ? 3.6 : 2.4, type === 1 ? 3.85 : 2.6, 40),
    new THREE.MeshBasicMaterial({ color: 0x9cc3ff, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.25; ring.visible = false;
  scene.add(ring);
  scene.add(g);
  return { g, ring, mats, type };
}

function syncShips(t) {
  const S = view.S;
  const seen = new Set();
  for (const [id, , , , lit, anchored, type] of (S && S.ships) || []) {
    const d = view.disp.get(id); if (!d) continue;
    seen.add(id);
    let s = ships.get(id);
    if (!s) { s = makeShip(type || 0); ships.set(id, s); }
    const x = X(d.x), z = Z(d.y);
    s.g.position.set(x, waveY(x, z, t) * 0.85, z);
    s.g.rotation.y = -d.a;
    s.g.rotation.x = Math.sin(t * 1.3 + id) * 0.06;
    s.g.rotation.z = (waveY(x + 1.2, z, t) - waveY(x - 1.2, z, t)) * 0.25;
    s.ring.visible = !!anchored;
    s.ring.position.set(x, 0.35, z);
    // 被照到時船身微微發暖，大家一眼看得出「這艘有照到」
    for (const m of s.mats) { m.emissive.setHex(lit ? 0x4a3010 : 0x000000); }
  }
  for (const [id, s] of ships) if (!seen.has(id)) { scene.remove(s.g); scene.remove(s.ring); ships.delete(id); }
}

/* ===================================================================== 特效 */
function burst(x, y, z, color, n, up) {
  const c = new THREE.Color(color);
  let k = 0;
  for (const p of pData) {
    if (p.life > 0) continue;
    const a = rand(0, Math.PI * 2), v = rand(1.5, 5);
    Object.assign(p, { x, y, z, vx: Math.cos(a) * v, vy: rand(up * 0.6, up * 1.4), vz: Math.sin(a) * v, life: rand(0.7, 1.4), max: 1.4, r: c.r, g: c.g, b: c.b, grav: up > 3 ? 6 : -1.2 });
    if (++k >= n) break;
  }
}
export function fxSaved(x, y) { burst(X(x), 0.6, Z(y), 0xffc86a, 40, 4); harborFlash = 1; }
export function fxWreck(x, y) { burst(X(x), 0.4, Z(y), 0xdfeaff, 55, 7); shake = 0.6; }
export function fxBell(s) {
  const r = ringsBell[s];
  r.userData.t = 0; r.visible = true;
  r.position.x = X((s + 0.5) * (W / 3)); r.position.z = Z(752);
}

function updateFx(dt, t, mode) {
  const pos = particles.geometry.attributes.position, col = particles.geometry.attributes.color;
  pData.forEach((p, i) => {
    if (p.life > 0) {
      p.life -= dt; p.vy -= p.grav * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.vx *= 0.97; p.vz *= 0.97;
      const k = Math.max(0, p.life / p.max);
      pos.setXYZ(i, p.x, p.y, p.z); col.setXYZ(i, p.r * k, p.g * k, p.b * k);
    } else { pos.setXYZ(i, 0, -50, 0); }
  });
  pos.needsUpdate = true; col.needsUpdate = true;
  for (const r of ringsBell) {
    r.userData.t += dt;
    const k = r.userData.t / 1.6;
    r.visible = k < 1;
    if (r.visible) { const s = 4 + k * 44; r.scale.set(s, s, 1); r.material.opacity = 0.9 * (1 - k); }
  }
  // 霧笛波紋：每艘船每 3.2 秒冒一圈，位置故意偏一點，只知道「大概在那」
  let used = 0;
  const S = view.S;
  if (mode !== 'lobby' && has('bell') && S && S.ships) {
    for (const [id] of S.ships) {
      const d = view.disp.get(id); if (!d || used >= ringsHint.length) continue;
      const cyc = Math.floor((t + id * 0.77) / 3.2), ph = (t + id * 0.77) % 3.2;
      if (ph > 1.3) continue;
      const nx = Math.sin(cyc * 12.9898 + id * 78.233) * 30, ny = Math.cos(cyc * 4.1414 + id * 3.7) * 30;
      const r = ringsHint[used++];
      r.visible = true; r.position.x = X(d.x + nx); r.position.z = Z(d.y + ny);
      const s = 0.8 + ph * 3.6; r.scale.set(s, s, 1); r.material.opacity = 0.7 * (1 - ph / 1.3);
    }
  }
  for (let i = used; i < ringsHint.length; i++) ringsHint[i].visible = false;
  // 浮標燈一閃一閃
  for (const b of view._buoyLights) b.userData.light.visible = ((t + b.userData.phase) % 2) < 0.35;
  harborFlash = Math.max(0, harborFlash - dt * 0.8);
  harborLight.intensity = 5 + harborFlash * 40;
  shake = Math.max(0, shake - dt);
}

/* ===================================================================== 每一幀 */
function currentMode() {
  if (lobbyMode || !view.S || view.phase === 'lobby') return 'lobby';
  if (has('chart')) return 'chart';
  if (has('lamp')) return 'lamp';
  return 'tower';
}
export function setLobbyMode(on) { lobbyMode = on; }

export function renderFrame(dt, t) {
  const mode = currentMode();
  const S = view.S;
  // 海浪
  const pos = sea.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, waveY(seaBase[i * 3], seaBase[i * 3 + 2], t));
  pos.needsUpdate = true;

  // 燈的方向、亮度、照多遠（大廳時自己慢慢掃）
  let aim, range, power, half, surge = 0;
  if (mode === 'lobby') { aim = Math.PI / 2 + Math.sin(t * 0.25) * 1.05; range = BASE_RANGE; power = 1; half = beamHalf(null); }
  else { aim = view.localAim; range = S.range || 0; power = S.power || 0; half = beamHalf(S.up); surge = S.surge || 0; }
  const dir = new THREE.Vector3(Math.cos(aim), 0, -Math.sin(aim));
  const rU = Math.max(1, range * U);
  const on = power > 0 && range > 0;
  spotFar.intensity = on ? 16 * Math.min(power, 1.2) : 0;
  spotNear.intensity = on ? 9 * Math.min(power, 1.2) : 0;
  spotFar.angle = half * 1.15; spotNear.angle = half * 1.35;
  spotFar.distance = rU * 1.18 + 12; spotNear.distance = 34;
  spotFar.target.position.set(dir.x * rU * 0.62, 0, LZ + dir.z * rU * 0.62);
  spotNear.target.position.set(dir.x * 15, 0, LZ + dir.z * 15);
  // 掌燈的人站在光柱圓錐裡面：畫出來會把整個畫面染成橘色，只剩正中間一個洞。改成只看海面被照亮的那一塊
  beam.visible = on && mode !== 'lamp';
  if (on) {
    const L = Math.hypot(rU, LAMP_Y);
    beam.position.set(0, LAMP_Y, LZ);
    beam.lookAt(dir.x * rU, 0, LZ + dir.z * rU);
    const rad = L * Math.tan(half);
    beam.scale.set(rad, rad, L);
    beam.material.uniforms.uOpacity.value = (mode === 'lamp' ? 0.22 : 0.5) * Math.min(1, power);
  }
  const glow = on ? Math.min(1.3, power) : 0.05;
  lampGlass.material.emissiveIntensity = 0.2 + glow * 1.6;
  lampCore.material.color.setScalar(on ? 1 : 0.25);
  lampPoint.intensity = 1 + glow * 5;
  scene.fog.density = surge ? 0.03 : 0.014;

  updateFx(dt, t, mode);

  // 鏡頭
  let cam = camTower;
  const shk = shake > 0 ? (Math.random() - 0.5) * shake * 0.6 : 0;
  lampGlass.visible = lampCore.visible = mode !== 'lamp';
  frameRig.visible = mode === 'lamp';
  galleryRail.visible = mode !== 'lamp';
  if (mode === 'lobby') {
    // 大廳：鏡頭低低浮在海上、回頭看燈塔（燈塔在畫面右邊，左邊留給表單）
    const a = Math.sin(t * 0.05);
    camTower.position.set(15 + a * 3, 4.2 + Math.sin(t * 0.4) * 0.25, 8 + a * 2);
    camTower.lookAt(13, 7.5, LZ);
  } else if (mode === 'tower') {
    camTower.position.set(shk, 23 + shk, LZ + 30);
    camTower.lookAt(0, 0, -6);
  } else if (mode === 'lamp') {
    cam = camLamp;
    camLamp.position.set(0, LAMP_Y + 0.15, LZ);
    camLamp.rotation.y = aim - Math.PI / 2 + shk * 0.05;
    camLamp.rotation.x = -0.13 + shk * 0.03;
  }
  if (mode !== 'lobby') syncShips(t); else if (ships.size) { for (const [, s] of ships) { scene.remove(s.g); scene.remove(s.ring); } ships.clear(); }

  if (mode === 'chart') {
    drawChart(t, chartFx);
    chartTex.needsUpdate = true;
    renderPass.scene = desk; renderPass.camera = camDesk; bloom.strength = 0.15;
  } else {
    renderPass.scene = scene; renderPass.camera = cam; bloom.strength = 0.75;
  }
  composer.render(dt);
  updateLabels(mode, cam);
}

// 海圖上也要畫鐘聲效果：記在這裡，chart.js 拿去畫
const chartFx = [];
export function chartFxBell(s) { chartFx.push({ k: 'ring', s, t: 0 }); }
export function tickChartFx(dt) { for (const f of chartFx) f.t += dt; while (chartFx.length && chartFx[0].t > 1.6) chartFx.shift(); }

// 左區／中區／右區的字，貼在遠方海面上，大家講話有共同的說法
const labelPts = [0, 1, 2].map((i) => new THREE.Vector3(X((i + 0.5) * (W / 3)), 2.5, Z(90)));
function updateLabels(mode, cam) {
  if (!labelsEl) return;
  const show = mode === 'tower' || mode === 'lamp';
  labelsEl.hidden = !show;
  if (!show) return;
  const w = labelsEl.clientWidth, h = labelsEl.clientHeight;
  [...labelsEl.children].forEach((el, i) => {
    const v = labelPts[i].clone().project(cam);
    const vis = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
    el.style.opacity = vis ? 1 : 0;
    if (vis) el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, -50%)`;
  });
}

/* ===================================================================== 滑鼠 → 燈的角度 */
const ray = new THREE.Raycaster();
export function pointerToAim(e, rect) {
  const mode = currentMode();
  const fx = (e.clientX - rect.left) / rect.width;
  if (mode === 'lamp' || mode === 'tower') {
    // 第一人稱：滑鼠在畫面最左＝燈轉到最左，最右＝最右
    return clamp(AIM_MAX - fx * (AIM_MAX - AIM_MIN), AIM_MIN, AIM_MAX);
  }
  if (mode === 'chart') {
    // 一個人全包時：在海圖上指哪，燈就轉去哪
    ray.setFromCamera(new THREE.Vector2(fx * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), camDesk);
    const hit = ray.intersectObject(paper)[0];
    if (!hit || !hit.uv) return null;
    const gx = hit.uv.x * W, gy = Math.min((1 - hit.uv.y) * H, 779);
    return clamp(Math.atan2(784 - gy, gx - 600), AIM_MIN, AIM_MAX);
  }
  return null;
}
