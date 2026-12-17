// 房主端：整個遊戲世界只在房主的瀏覽器裡跑。
// 其他人只送「我按了什麼」過來、收「現在世界長怎樣」回去畫，大家看到的一定是同一份世界。
import {
  W, H, LH, HARBOR, HARBOR_R, SHORE_Y, BAY_HALF, AIM_MIN, AIM_MAX, BASE_RANGE, MAX_WRECK,
  NIGHTS, SHIP_TYPES, UPGRADES, rolesFor, clamp, rand, angDiff, angleFromLH, sectorOf, makeRocks,
  beamHalf, rangeMul, bellCdMax, SECTOR_NAMES,
} from './config.js';
import { net } from './state.js';
import { broadcast } from './net.js';

export const host = {
  players: [],   // [{id, name, roles}]
  G: null,       // 遊戲狀態
  timer: null,
  last: 0,

  reset() {
    this.players = [];
    this.G = { ph: 'lobby', night: 0, results: [], bank: 0, up: {} };
    if (!this.timer) {
      this.last = performance.now();
      // 一秒跑 20 次。分頁被藏到背景時瀏覽器會放慢它，所以房主要把分頁開在前面
      this.timer = setInterval(() => this.tick(), 50);
    }
  },

  assign() {
    const sets = rolesFor(this.players.length);
    this.players.forEach((p, i) => { p.roles = sets[i] || []; });
  },

  sendRoster() {
    broadcast({ t: 'roster', code: net.code, hostId: net.myId,
      players: this.players.map((p) => ({ id: p.id, name: p.name, roles: p.roles })) });
  },

  addPlayer(id, name) {
    if (this.players.some((p) => p.id === id)) return;
    // 第二道關：hello 晚到時房間可能已經滿了或開始玩了（連線那關只看當下）
    if (this.players.length >= 4 || this.G.ph !== 'lobby') return;
    this.players.push({ id, name: String(name).slice(0, 12), roles: [] });
    this.assign();
    this.sendRoster();
  },

  removePlayer(id) {
    const before = this.players.length;
    this.players = this.players.filter((p) => p.id !== id);
    if (this.players.length === before) return;
    this.assign(); // 有人斷線就把工作重新分給還在的人，遊戲不中斷
    // 斷線的人剛好拿著求救碼 → 改給還在的人
    const f = this.G.gen && this.G.gen.fault;
    if (f && f.holder === id) {
      const others = this.players.filter((p) => !p.roles.includes('engine'));
      f.holder = (others[0] || this.players[0] || {}).id || null;
    }
    this.sendRoster();
    if (this.G.ph === 'play' || this.G.ph === 'intro') this.event({ k: 'toast', msg: '有人斷線了，工作已經重新分配。', bad: true });
  },

  has(id, role) { const p = this.players.find((x) => x.id === id); return !!(p && p.roles.includes(role)); },
  nameOf(id) { const p = this.players.find((x) => x.id === id); return p ? p.name : '有人'; },

  // 每個人這一夜做了什麼，拿來頒稱號
  st(id) {
    const S = this.G.stats || (this.G.stats = {});
    return S[id] || (S[id] = { bell: 0, bellSec: [0, 0, 0], pump: 0, pumpGood: 0, wrong: 0, fixed: 0 });
  },

  // 收到某位玩家的操作
  onMsg(id, m) {
    if (!m || typeof m !== 'object') return;
    const G = this.G;
    switch (m.t) {
      case 'hello': this.addPlayer(id, m.name || '守夜人'); return;
      // 以下只有房主能按
      case 'start': if (id === net.myId && G.ph === 'lobby') { G.results = []; G.bank = 0; G.up = {}; this.startNight(0); } return;
      case 'next': if (id === net.myId && G.ph === 'end') { const r = G.results[G.results.length - 1]; this.startNight(r.ok ? G.night + 1 : G.night); } return;
      case 'lobby': if (id === net.myId) { G.ph = 'lobby'; this.snapshot(); } return;
      case 'shuffle': if (id === net.myId && G.ph === 'lobby') {
          // 把玩家順序打亂再重新分配，每個人都可能換到不同工作
          const ps = this.players; for (let i = ps.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [ps[i], ps[j]] = [ps[j], ps[i]]; }
          this.assign(); this.sendRoster(); } return;
      // 兩夜之間買升級：誰都能按，點數是大家共用的
      case 'buy': {
        const u = UPGRADES.find((x) => x.key === m.k);
        if (G.ph !== 'end' || !u || G.up[u.key] || G.bank < u.cost) return;
        G.bank -= u.cost; G.up[u.key] = 1;
        this.event({ k: 'buy', who: this.nameOf(id), name: u.name });
        return;
      }
    }
    if (G.ph !== 'play') return;
    const gen = G.gen;
    switch (m.t) {
      case 'aim': if (this.has(id, 'lamp') && typeof m.v === 'number') G.aim = clamp(m.v, AIM_MIN, AIM_MAX); break;
      case 'bell': if (this.has(id, 'bell') && G.bellCd <= 0 && [0, 1, 2].includes(m.s)) {
          G.bellCd = bellCdMax(G.up);
          for (const s of G.ships) if (sectorOf(s.x) === m.s) s.anchor = 4;
          const st = this.st(id); st.bell++; st.bellSec[m.s]++;
          this.event({ k: 'bell', s: m.s });
        } break;
      case 'pump': if (this.has(id, 'engine')) {
          gen.fuel = clamp(gen.fuel + (m.good ? (G.up.tank ? 20 : 15) : 3), 0, 100);
          const st = this.st(id); st.pump++; if (m.good) st.pumpGood++;
        } break;
      case 'vent': if (this.has(id, 'engine')) gen.vent = !!m.on; break;
      case 'boost': if (this.has(id, 'engine')) gen.boost = !!m.on; break;
      case 'sw': if (this.has(id, 'engine') && gen.fault && [0, 1, 2, 3].includes(m.i)) {
          const f = gen.fault;
          if (f.code[f.prog] === m.i) {
            f.prog++;
            if (f.prog >= f.code.length) { gen.fault = null; this.st(id).fixed++; this.event({ k: 'fixed' }); }
          } else { f.prog = 0; this.st(id).wrong++; this.event({ k: 'wrong' }); }
        } break;
    }
  },

  event(e) { (this.G.ev || (this.G.ev = [])).push(e); },

  startNight(n) {
    const cfg = NIGHTS[n];
    const G = this.G;
    G.ph = 'intro'; G.introT = 4; G.night = n; G.t = 0;
    G.ships = []; G.nextShipId = 1; G.aim = Math.PI / 2;
    G.saved = 0; G.lost = 0; G.wrecked = 0; G.bellCd = 0; G.earned = 0;
    G.gen = { fuel: 85, heat: 20, vent: false, boost: false, fault: null, overheat: 0 };
    G.faultT = cfg.faultEvery ? cfg.faultEvery * rand(0.6, 1) : 0;
    G.surgeT = cfg.surgeEvery ? cfg.surgeEvery * rand(0.6, 1) : 0; G.surge = 0;
    G.ev = [];
    G.stats = {}; G.team = { litWreck: 0, litSave: 0, overheat: 0 };
    // 出船順序：這一夜的船種打亂；時間平均撒在前 62% 的時間裡，留時間讓最後一艘也有機會回港
    const types = cfg.types.slice();
    for (let i = types.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [types[i], types[j]] = [types[j], types[i]]; }
    G.queue = types;
    G.spawns = types.map((_, i) => 3 + (cfg.dur * 0.62 - 3) * (i / Math.max(1, types.length - 1)) + rand(-2, 2)).sort((a, b) => a - b);
    G.rocks = makeRocks(cfg.rocks);
    this.assign();
    this.sendRoster();
    broadcast({ t: 'night', n, rocks: G.rocks });
  },

  spawnShip() {
    const G = this.G;
    const type = G.queue.shift() || 0;
    const x = rand(140, 1060);
    const tx = rand(80, 1120); // 沒人引導時，船會朝這個方向一路漂下去
    G.ships.push({ id: G.nextShipId++, type, x, y: -18, a: Math.atan2(H - -18, tx - x), anchor: 0, lit: false, litAgo: 99, entered: false, zigT: rand(2, 4) });
  },

  endNight(ok, why) {
    const G = this.G;
    const cfg = NIGHTS[G.night];
    G.results.push({ n: G.night, ok, why, saved: G.saved, lost: G.lost, wrecked: G.wrecked, total: cfg.types.length,
      earned: G.earned, titles: this.makeTitles() });
    G.ph = (ok && G.night === NIGHTS.length - 1) ? 'over' : 'end';
    G.gen.vent = false; G.gen.boost = false;
  },

  // 每夜結束頒稱號：每個人照他負責的工作，挑這一夜最有梗的一件事
  makeTitles() {
    const G = this.G, T = G.team;
    return this.players.map((p) => {
      const s = this.st(p.id);
      const cands = []; // [分數, 稱號, 一句話]，分數高的勝出
      if (p.roles.includes('lamp')) {
        if (T.litWreck) cands.push([90, '把船照上礁的那盞燈', `照著照著，${T.litWreck} 艘船撞上去了`]);
        if (T.litSave >= 3) cands.push([70, '引路人', `親手照回港 ${T.litSave} 艘船`]);
        else if (T.litSave === 0) cands.push([20, '在燈室打瞌睡', '這一夜一艘船都沒照回港']);
        else cands.push([20, '手電筒愛好者', `照回港 ${T.litSave} 艘船`]);
      }
      if (p.roles.includes('engine')) {
        if (s.wrong >= 3) cands.push([85, '手比腦快', `按錯開關 ${s.wrong} 次`]);
        if (T.overheat) cands.push([80, '烤燈塔的人', `發電機過熱 ${T.overheat} 次`]);
        if (s.pump >= 8 && s.pumpGood / s.pump >= 0.6) cands.push([60, '幫浦職人', `${s.pump} 次幫浦裡 ${s.pumpGood} 次打在綠區`]);
        if (s.pump === 0) cands.push([30, '機房觀光客', '這一夜一次幫浦都沒搖']); // 保底稱號別寫出「搖了 0 次」
        else cands.push([30, '幫浦永動機', `搖了 ${s.pump} 次幫浦`]);
      }
      if (p.roles.includes('bell')) {
        if (s.bell === 0) cands.push([75, '忘記有鐘的人', '這一夜一次鐘都沒敲']);
        else if (s.bell >= 12) cands.push([78, '鐘聲狂魔', `敲了 ${s.bell} 次鐘`]);
        else {
          const top = s.bellSec.indexOf(Math.max(...s.bellSec));
          cands.push([40, `${SECTOR_NAMES[top]}區常客`, `敲了 ${s.bell} 次鐘，${s.bellSec[top]} 次在${SECTOR_NAMES[top]}區`]);
        }
      }
      if (p.roles.includes('chart')) {
        // 句子都寫「這一夜」：天亮畫面上面的數字是整局加總，稱號只看最後一夜，寫「整夜」會跟上面的觸礁數打架
        if (G.wrecked === 0) cands.push([65, '零失誤領航員', '這一夜沒有一艘船觸礁']);
        else cands.push([50, '看得到卻救不了', `眼睜睜看著 ${G.wrecked} 艘船觸礁`]);
      }
      cands.sort((a, b) => b[0] - a[0]);
      const c = cands[0] || [0, '守夜人', ''];
      return { id: p.id, name: p.name, title: c[1], line: c[2] };
    });
  },

  tick() {
    const now = performance.now();
    let dt = (now - this.last) / 1000; this.last = now;
    dt = Math.min(dt, 1.2); // 背景分頁被放慢時，一次最多補 1.2 秒，避免船瞬移
    const G = this.G;
    // 心跳：大廳時沒有畫面要送，每 2 秒送一次 ping，朋友才知道房主還在
    this.pingAcc = (this.pingAcc || 0) + dt;
    if (this.pingAcc > 2) {
      this.pingAcc = 0;
      if (!G || G.ph === 'lobby') broadcast({ t: 'ping' });
      // 有人 25 秒都沒消息（瀏覽器直接關掉時，連線斷掉的通知可能很久才來）→ 當他離開
      for (const [pid, c] of net.conns) if (now - (c.lastSeen || now) > 25000) { c.close(); net.conns.delete(pid); this.removePlayer(pid); }
    }
    if (!G || G.ph === 'lobby') return;
    // 被放慢時切成小步算，碰撞才不會穿過去
    const steps = Math.ceil(dt / 0.05);
    for (let i = 0; i < steps; i++) this.step(dt / steps);
    // 世界照樣每 50ms 算一次，但現況每 100ms 才送一次：Supabase 免費方案每秒 100 則上限（見 js/net.js 開頭）
    // 中間發生的事件（G.ev）會留著，下一次送現況時一起帶
    this.snapAcc = (this.snapAcc || 0) + dt;
    if (this.snapAcc >= 0.1) { this.snapAcc = 0; this.snapshot(); }
  },

  step(dt) {
    const G = this.G;
    if (G.ph === 'intro') { G.introT -= dt; if (G.introT <= 0) G.ph = 'play'; return; }
    if (G.ph !== 'play') return;
    const cfg = NIGHTS[G.night];
    const up = G.up;
    G.t += dt;
    G.bellCd = Math.max(0, G.bellCd - dt);

    while (G.spawns.length && G.spawns[0] <= G.t) { G.spawns.shift(); this.spawnShip(); }

    // ---- 發電機 ----
    const gen = G.gen;
    const boostOn = gen.boost && gen.fuel > 0 && gen.overheat <= 0;
    gen.fuel = clamp(gen.fuel - (0.75 + (boostOn ? 1.8 : 0)) * (up.tank ? 0.7 : 1) * dt, 0, 100);
    gen.heat = clamp(gen.heat + ((1.1 + (boostOn ? 3.2 : 0)) * (up.cool ? 0.65 : 1) - (gen.vent ? 7 : 0)) * dt, 0, 100);
    if (gen.overheat > 0) gen.overheat -= dt;
    if (gen.heat >= 100 && gen.overheat <= 0) { gen.overheat = 6; gen.heat = 62; G.team.overheat++; this.event({ k: 'overheat' }); }
    if (cfg.faultEvery && !gen.fault) {
      G.faultT -= dt;
      if (G.faultT <= 0) {
        // 求救碼只給「不是顧機房」的人看，逼機房的人開口問
        const others = this.players.filter((p) => !p.roles.includes('engine'));
        const pool = others.length ? others : this.players;
        const holder = pool[(Math.random() * pool.length) | 0];
        gen.fault = { code: [0, 1, 2].map(() => (Math.random() * 4) | 0), prog: 0, holder: holder ? holder.id : null };
        G.faultT = cfg.faultEvery * rand(0.8, 1.2);
        this.event({ k: 'fault' });
      }
    }

    // ---- 濃霧 ----
    if (cfg.surgeEvery) {
      if (G.surge > 0) { G.surge -= dt; if (G.surge <= 0) this.event({ k: 'surgeEnd' }); }
      else { G.surgeT -= dt; if (G.surgeT <= 0) { G.surge = 15; G.surgeT = cfg.surgeEvery * rand(0.8, 1.2); this.event({ k: 'surge' }); } }
    }

    // ---- 燈的亮度與照多遠 ----
    let power = 1;
    if (gen.overheat > 0 || gen.fuel <= 0) power = 0;
    else { if (gen.vent) power *= 0.5; if (gen.fault) power *= 0.5; if (boostOn) power *= 1.35; }
    const fog = G.surge > 0 ? 0.55 : 1;
    G.power = power;
    G.range = BASE_RANGE * Math.min(power, 1.35) * fog * rangeMul(up);
    const half = beamHalf(up);

    // ---- 船 ----
    for (const s of G.ships) {
      const T = SHIP_TYPES[s.type];
      if (s.anchor > 0) s.anchor -= dt;
      const d = Math.hypot(s.x - LH.x, s.y - LH.y);
      s.lit = power > 0 && d < G.range && Math.abs(angDiff(angleFromLH(s.x, s.y), G.aim)) < half;
      s.litAgo = s.lit ? 0 : s.litAgo + dt;
      let speed;
      if (s.anchor > 0) speed = 0;
      else if (s.lit) {
        // 看到燈光：慢慢轉向港口，速度也變快。貨輪轉得特別慢
        const want = Math.atan2(HARBOR.y - s.y, HARBOR.x - s.x);
        s.a += clamp(angDiff(want, s.a), -T.turn * dt, T.turn * dt);
        speed = T.lit;
      } else {
        s.a += rand(-0.05, 0.05) * dt; // 沒人引導就隨波漂
        if (s.type === 2) { s.zigT -= dt; if (s.zigT <= 0) { s.zigT = rand(2, 4); s.a += rand(-0.7, 0.7); } } // 快艇亂轉
        speed = T.drift;
      }
      s.x += Math.cos(s.a) * speed * dt;
      s.y += Math.sin(s.a) * speed * dt;
      if (s.y > 10) s.entered = true;

      if (Math.hypot(s.x - HARBOR.x, s.y - HARBOR.y) < HARBOR_R) {
        s.dead = 'saved'; G.saved++; G.bank += T.value; G.earned += T.value;
        if (s.litAgo < 6) G.team.litSave++;
        this.event({ k: 'saved', x: s.x, y: s.y, v: T.value }); continue;
      }
      if (G.rocks.some((r) => Math.hypot(s.x - r.x, s.y - r.y) < r.r + T.r)) {
        s.dead = 'wreck'; G.wrecked++; if (s.litAgo < 2) G.team.litWreck++;
        this.event({ k: 'wreck', x: s.x, y: s.y }); continue;
      }
      if (s.y > SHORE_Y && Math.abs(s.x - HARBOR.x) > BAY_HALF) { s.dead = 'wreck'; G.wrecked++; this.event({ k: 'wreck', x: s.x, y: s.y, shore: true }); continue; }
      if (s.x < -30 || s.x > W + 30 || (s.entered && s.y < -30)) { s.dead = 'lost'; G.lost++; this.event({ k: 'lost' }); continue; }
    }
    G.ships = G.ships.filter((s) => !s.dead);

    if (G.wrecked >= MAX_WRECK) return this.endNight(false, `${MAX_WRECK} 艘船觸礁了`);
    if (G.t >= cfg.dur) return this.endNight(true);
    if (!G.spawns.length && !G.ships.length) return this.endNight(true); // 今晚的船都處理完了，提早天亮
  },

  // 把世界現況打包送出去。數字四捨五入，封包小一點
  snapshot() {
    const G = this.G;
    const r1 = (v) => Math.round(v * 10) / 10;
    const msg = { t: 's', ph: G.ph, n: G.night, results: G.results, bank: G.bank, up: G.up };
    if (G.ph !== 'lobby') {
      const cfg = NIGHTS[G.night];
      Object.assign(msg, {
        left: r1(cfg.dur - (G.t || 0)), intro: r1(G.introT || 0),
        ships: (G.ships || []).map((s) => [s.id, r1(s.x), r1(s.y), Math.round(s.a * 100) / 100, s.lit ? 1 : 0, s.anchor > 0 ? 1 : 0, s.type]),
        aim: Math.round(G.aim * 1000) / 1000, power: r1(G.power || 0), range: Math.round(G.range || 0),
        surge: G.surge > 0 ? 1 : 0, bellCd: r1(G.bellCd || 0),
        gen: G.gen ? { fuel: r1(G.gen.fuel), heat: r1(G.gen.heat), vent: G.gen.vent, boost: G.gen.boost, overheat: G.gen.overheat > 0 ? 1 : 0,
          fault: G.gen.fault ? { code: G.gen.fault.code, prog: G.gen.fault.prog, holder: G.gen.fault.holder } : null } : null,
        saved: G.saved || 0, lost: G.lost || 0, wrecked: G.wrecked || 0,
        ev: G.ev || [],
      });
    }
    G.ev = [];
    broadcast(msg);
  },
};
