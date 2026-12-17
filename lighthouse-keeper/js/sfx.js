// 聲音：全部用 Web Audio 現場合成，不用載音檔
export const sfx = (() => {
  let ac = null, master = null, waves = null;
  function init() {
    if (ac) return;
    ac = new (window.AudioContext || window.webkitAudioContext)();
    master = ac.createGain(); master.gain.value = 0.5; master.connect(ac.destination);
  }
  function tone(freq, dur, type, vol, when = 0, glide) {
    if (!ac) return;
    const t0 = ac.currentTime + when;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t0);
    if (glide) o.frequency.exponentialRampToValueAtTime(glide, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(master); o.start(t0); o.stop(t0 + dur + 0.05);
  }
  function noise(dur, vol, freq) {
    if (!ac) return;
    const buf = ac.createBuffer(1, ac.sampleRate * dur, ac.sampleRate);
    const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const s = ac.createBufferSource(); s.buffer = buf;
    const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
    const g = ac.createGain(); g.gain.value = vol;
    s.connect(f).connect(g).connect(master); s.start();
  }
  return {
    init,
    // 海浪背景：濾波過的雜訊，音量慢慢起伏
    start() {
      init(); if (waves) return;
      const len = ac.sampleRate * 4, buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const s = ac.createBufferSource(); s.buffer = buf; s.loop = true;
      const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420;
      const g = ac.createGain(); g.gain.value = 0.05;
      const lfo = ac.createOscillator(), lg = ac.createGain(); lfo.frequency.value = 0.12; lg.gain.value = 0.035;
      lfo.connect(lg).connect(g.gain); lfo.start();
      s.connect(f).connect(g).connect(master); s.start(); waves = s;
    },
    bell() { [440, 1108, 1660].forEach((f, i) => tone(f, 2.4 - i * 0.6, 'sine', 0.22 / (i + 1))); },
    chime() { tone(880, 0.5, 'triangle', 0.12); tone(1320, 0.7, 'triangle', 0.1, 0.12); },
    crash() { noise(0.9, 0.6, 900); tone(90, 0.6, 'sawtooth', 0.12, 0, 40); },
    alarm() { tone(660, 0.18, 'square', 0.06); tone(520, 0.18, 'square', 0.06, 0.22); },
    buzz() { tone(140, 0.25, 'square', 0.08); },
    horn() { tone(98, 1.8, 'sawtooth', 0.07); tone(147, 1.8, 'sawtooth', 0.04); },
    pump(good) { tone(good ? 520 : 260, 0.12, 'triangle', 0.08); },
    dawn() { [523, 659, 784].forEach((f, i) => tone(f, 1.2, 'sine', 0.08, i * 0.15)); },
    buy() { [660, 880, 1320].forEach((f, i) => tone(f, 0.35, 'triangle', 0.09, i * 0.07)); },
  };
})();
