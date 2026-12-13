// Effects: confetti, and sounds made with WebAudio (no audio files): drumroll, winner fanfare, timer bells.
let ctx = null;
export function audio() {
  if (!ctx) { const A = window.AudioContext || window.webkitAudioContext; if (!A) return null; ctx = new A(); }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(a, { freq, start = 0, dur = 0.4, type = 'sine', gain = 0.2, attack = 0.01, bend = 0 }) {
  const t0 = a.currentTime + start;
  const o = a.createOscillator(), g = a.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t0);
  if (bend) o.frequency.exponentialRampToValueAtTime(freq * bend, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(a.destination);
  o.start(t0); o.stop(t0 + dur + 0.05);
}

// A bell: a few inharmonic partials that ring and fade.
export function bell(times = 1) {
  const a = audio(); if (!a) return;
  for (let i = 0; i < times; i++) {
    const s = i * 0.45;
    [[880, .22], [1760 * 1.003, .08], [2640 * 0.997, .05], [440, .08]].forEach(([f, g]) => tone(a, { freq: f, start: s, dur: 1.6, gain: g, attack: 0.004 }));
  }
}

// Snare-like drumroll from filtered noise bursts, getting louder.
export function drumroll(seconds = 2.4) {
  const a = audio(); if (!a) return;
  const len = Math.floor(a.sampleRate * 0.05);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
  const hits = Math.floor(seconds / 0.045);
  for (let i = 0; i < hits; i++) {
    const src = a.createBufferSource(); src.buffer = buf;
    const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1800; f.Q.value = 0.7;
    const g = a.createGain(); g.gain.value = 0.08 + 0.32 * (i / hits);
    src.connect(f).connect(g).connect(a.destination);
    src.start(a.currentTime + i * 0.045);
  }
  // Final cymbal-ish crash.
  const crash = a.createBufferSource();
  const cl = Math.floor(a.sampleRate * 1.4), cb = a.createBuffer(1, cl, a.sampleRate), cd = cb.getChannelData(0);
  for (let i = 0; i < cl; i++) cd[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / cl, 3);
  crash.buffer = cb;
  const hp = a.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 5000;
  const cg = a.createGain(); cg.gain.value = 0.35;
  crash.connect(hp).connect(cg).connect(a.destination);
  crash.start(a.currentTime + seconds);
}

// Bright brass-like fanfare: G C E G — E G (major arpeggio with a held top note).
export function fanfare(delay = 0) {
  const a = audio(); if (!a) return;
  const notes = [[392, 0, .16], [523.25, .16, .16], [659.25, .32, .16], [783.99, .48, .34], [659.25, .86, .14], [783.99, 1.0, 1.1]];
  for (const [f, s, d] of notes) {
    tone(a, { freq: f, start: delay + s, dur: d + .12, type: 'sawtooth', gain: .07, attack: .02 });
    tone(a, { freq: f * 2, start: delay + s, dur: d + .1, type: 'triangle', gain: .05, attack: .02 });
    tone(a, { freq: f / 2, start: delay + s, dur: d + .15, type: 'square', gain: .025, attack: .02 });
  }
  // A final chord.
  [523.25, 659.25, 783.99, 1046.5].forEach(f => tone(a, { freq: f, start: delay + 1.0, dur: 1.6, type: 'triangle', gain: .05, attack: .03 }));
}

// Soft chime for celebrations.
export function chime() {
  const a = audio(); if (!a) return;
  [[1046.5, 0], [1318.5, .12], [1568, .24], [2093, .36]].forEach(([f, s]) => tone(a, { freq: f, start: s, dur: .9, gain: .09, attack: .005 }));
}

// Confetti burst on a full-screen canvas.
export function confetti({ count = 160, duration = 3800, colors: palette } = {}) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.createElement('canvas');
  c.className = 'confetti';
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  c.width = innerWidth * dpr; c.height = innerHeight * dpr;
  document.body.appendChild(c);
  const g = c.getContext('2d'); g.scale(dpr, dpr);
  const colors = palette || ['#da8d67', '#015b9a', '#062b4d', '#c4a35a', '#8cc0ec', '#e9a27f', '#ffffff'];
  const parts = Array.from({ length: count }, () => ({
    x: innerWidth / 2 + (Math.random() - .5) * innerWidth * .3, y: innerHeight * .35,
    vx: (Math.random() - .5) * 14, vy: -Math.random() * 14 - 4, r: Math.random() * Math.PI, vr: (Math.random() - .5) * .3,
    w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, c: colors[Math.floor(Math.random() * colors.length)],
  }));
  const start = performance.now();
  const step = now => {
    const k = now - start;
    g.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vy += .32; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.globalAlpha = Math.max(0, 1 - k / duration);
      g.fillStyle = p.c; g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2))); g.restore();
    }
    if (k < duration) requestAnimationFrame(step); else c.remove();
  };
  requestAnimationFrame(step);
}
