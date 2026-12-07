'use strict';
(() => {
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const kitty = $('#kitty'), fx = $('#fx'), voiceBtn = $('#voiceBtn');
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];

/* ---------- settings + progress (per device) ---------- */
const DEF = { pace: '1.2', sens: 'normal', mic: 'on', who: 'cat' };
const PDEF = { world: 0, voice: 'squeaky', hat: '' };
const TDEF = { used: 0, locked: false }; // play-time used (ms) since a grown-up last started a session
function load(k, d) { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || '{}') }; } catch (e) { return { ...d }; } }
let S = load('mishu', DEF), P = load('mishu-progress', PDEF), T = load('mishu-time', TDEF);
const save = () => { try { localStorage.setItem('mishu', JSON.stringify(S)); localStorage.setItem('mishu-progress', JSON.stringify(P)); localStorage.setItem('mishu-time', JSON.stringify(T)); } catch (e) {} };
const SENS = { quiet: 0.010, normal: 0.018, noisy: 0.035 };

/* ---------- voices ---------- */
const VOICES = [
  { id: 'squeaky', icon: '🐭', pitch: 1.5 },
  { id: 'chip',    icon: '🐿️', pitch: 1.85 },
  { id: 'baby',    icon: '👶', pitch: 1.35, vib: [6, 0.025] },
  { id: 'giant',   icon: '🦕', pitch: 0.72, pace: 1.1 },
  { id: 'robot',   icon: '🤖', pitch: 1.1, ring: 70 },
  { id: 'echo',    icon: '🏔️', pitch: 1.3, echo: true },
  { id: 'under',   icon: '🐠', pitch: 1.3, water: true },
  { id: 'jelly',   icon: '🍮', pitch: 1.45, vib: [9, 0.08] },
  { id: 'monster', icon: '👹', pitch: 0.62, growl: true },
  { id: 'alien',   icon: '👽', pitch: 1.6, ring: 35, flange: true },
];

/* ---------- places (all open from the start: nothing to earn or unlock) ---------- */
const WORLDS = [
  { id: 'home',   icon: '🏠', hat: '🎀', decor: [] },
  { id: 'garden', icon: '🌳', hat: '🎩',
    decor: [['🌳', 10, 50, 96], ['🌷', 28, 60, 40], ['🌼', 72, 61, 36], ['🌻', 90, 54, 60], ['☀️', 82, 14, 64], ['☁️', 50, 12, 56]] },
  { id: 'beach',  icon: '🏖️', hat: '👒',
    decor: [['🌴', 9, 44, 110], ['☀️', 82, 12, 64], ['⛵', 64, 46, 42], ['🐚', 84, 84, 34], ['🦀', 14, 86, 40]] },
  { id: 'space',  icon: '🚀', hat: '👑',
    decor: [['🪐', 78, 16, 70], ['🌙', 14, 14, 56], ['🚀', 88, 46, 52], ['🌍', 12, 48, 44]] },
  { id: 'party',  icon: '🎈', hat: '🧢',
    decor: [['🎈', 8, 24, 60], ['🎈', 90, 30, 60], ['🧁', 86, 80, 40]] },
];
const VOICE = () => VOICES.find(v => v.id === P.voice) || VOICES[0];

/* ---------- audio ---------- */
let ctx, master, voiceBus, analyser, talkGain, stream, proc;
let state = 'off';            // off | listen | record | play
let talking = false;          // Mishu is speaking (text-to-speech)
let learnOn = false;          // a lesson is running
let heardHook = null;         // a lesson is waiting for the child to speak
let lastLoudTip = 0;
let busyUntil = 0;            // mic ignored until then (own sounds)
let actUntil = 0;             // no new action until then
let lastActive = performance.now();

function initAudio() {
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14; comp.ratio.value = 6;
  master = ctx.createGain(); master.gain.value = 1;
  master.connect(comp); comp.connect(ctx.destination);
  analyser = ctx.createAnalyser(); analyser.fftSize = 512;
  voiceBus = ctx.createGain(); voiceBus.connect(analyser); analyser.connect(master);
  talkGain = ctx.createGain(); talkGain.gain.value = 2.4; talkGain.connect(voiceBus);
}

async function initMic() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('nomic');
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const src = ctx.createMediaStreamSource(stream);
  proc = ctx.createScriptProcessor(2048, 1, 1);
  const mute = ctx.createGain(); mute.gain.value = 0;
  src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
  proc.onaudioprocess = onMic;
  state = 'listen';
}

const PRE = 8;
let ring = [], rec = [], voicedMs = 0, silentMs = 0, floor = 0.006, loudRun = 0;
function onMic(e) {
  const d = e.inputBuffer.getChannelData(0);
  let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * d[i];
  const rms = Math.sqrt(s / d.length);
  const ms = d.length / ctx.sampleRate * 1000;
  const now = performance.now();
  voiceBtn.classList.toggle('on', S.mic === 'on' && state !== 'off');
  if (S.mic !== 'on' || state === 'off' || state === 'play' || now < busyUntil || talking || (learnOn && !heardHook)) {
    ring.length = 0; loudRun = 0; if (state === 'record') { state = 'listen'; endHear(); } return;
  }
  const thr = Math.max(SENS[S.sens] || SENS.normal, floor * 3);
  voiceBtn.style.setProperty('--lvl', Math.min(1, rms / thr).toFixed(2));
  if (state === 'listen') {
    ring.push(new Float32Array(d)); if (ring.length > PRE) ring.shift();
    if (rms > thr) {
      if (++loudRun >= 2) { state = 'record'; rec = ring.slice(); ring = []; voicedMs = loudRun * ms; silentMs = 0; startHear(); }
    } else { loudRun = 0; floor = Math.min(0.08, floor * 0.97 + rms * 0.03); }
  } else if (state === 'record') {
    rec.push(new Float32Array(d));
    if (rms > thr * 0.6) { voicedMs += ms; silentMs = 0; } else silentMs += ms;
    if (silentMs > 850 || rec.length * ms > 8000) finishRecording(ms);
  }
}

function startHear() { wake(); voiceBtn.classList.add('hear'); if (!busyPose()) pose('listen', 0); }
function endHear() { voiceBtn.classList.remove('hear'); if (cur === 'listen') pose(null); }

function finishRecording(chunkMs) {
  endHear();
  if (voicedMs < 260) { state = 'listen'; rec = []; return; }
  const keep = Math.max(1, rec.length - Math.floor(Math.max(0, silentMs - 200) / chunkMs));
  const parts = rec.slice(0, keep); rec = [];
  const len = parts.reduce((a, p) => a + p.length, 0);
  const data = new Float32Array(len); let o = 0;
  for (const p of parts) { data.set(p, o); o += p.length; }
  const f = Math.min(400, len >> 3);
  for (let i = 0; i < f; i++) { data[i] *= i / f; data[len - 1 - i] *= i / f; }
  if (heardHook) { const h = heardHook; heardHook = null; state = 'listen'; h(data); return; }
  let peak = 0; for (let i = 0; i < len; i += 64) peak = Math.max(peak, Math.abs(data[i]));
  const now = performance.now();
  // Very loud shouting: gently model a soft voice (at most every 2 minutes).
  const loud = peak > 0.6 && now - lastLoudTip > 120000;
  if (loud) lastLoudTip = now;
  playVoice(data, true, loud ? () => say('Wow, that was loud! Can you say it softly, like a whisper?', 0.8, 'ouch') : null);
}

/* Time-stretch without changing pitch (WSOLA). Lets us raise the pitch
   while keeping the words at a calm, child-friendly pace. */
function stretch(x, factor, sr) {
  const N = (Math.round(sr * 0.04) >> 1) << 1, Hs = N >> 1, tol = Math.round(sr * 0.01);
  if (Math.abs(factor - 1) < 0.02 || x.length < N * 2) return x;
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const outLen = Math.floor(x.length * factor);
  const out = new Float32Array(outLen + N);
  let prev = 0;
  for (let o = 0; o < outLen; o += Hs) {
    const nominal = Math.round(o / factor);
    let best = nominal;
    if (o > 0) {
      const nat = prev + Hs; let bestC = -Infinity;
      const lo = Math.max(0, nominal - tol), hi = Math.min(x.length - N, nominal + tol);
      for (let p = lo; p <= hi; p += 2) {
        let c = 0;
        for (let i = 0; i < N; i += 8) c += x[p + i] * (x[nat + i] || 0);
        if (c > bestC) { bestC = c; best = p; }
      }
    }
    best = Math.max(0, Math.min(x.length - N, best));
    for (let i = 0; i < N; i++) out[o + i] += x[best + i] * win[i];
    prev = best;
  }
  return out.subarray(0, outLen);
}

function buildFx(v, src, dest) {
  const nodes = [], mk = n => (nodes.push(n), n);
  let head = src, tail = 0;
  if (v.vib) {
    const l = mk(ctx.createOscillator()); l.frequency.value = v.vib[0];
    const g = mk(ctx.createGain()); g.gain.value = v.vib[1] * v.pitch;
    l.connect(g); g.connect(src.playbackRate); l.start();
  }
  if (v.ring) {
    const o = mk(ctx.createOscillator()); o.frequency.value = v.ring;
    const rg = mk(ctx.createGain()); rg.gain.value = 0; o.connect(rg.gain); o.start();
    const dry = mk(ctx.createGain()); dry.gain.value = 0.35;
    const mix = mk(ctx.createGain());
    head.connect(rg); rg.connect(mix); head.connect(dry); dry.connect(mix); head = mix;
  }
  if (v.growl) {
    const ws = mk(ctx.createWaveShaper()); const c = new Float32Array(1024);
    for (let i = 0; i < c.length; i++) { const x = i / 512 - 1; c[i] = Math.tanh(3 * x); }
    ws.curve = c;
    const lp = mk(ctx.createBiquadFilter()); lp.type = 'lowpass'; lp.frequency.value = 2000;
    const g = mk(ctx.createGain()); g.gain.value = 0.6;
    head.connect(ws); ws.connect(lp); lp.connect(g); head = g;
  }
  if (v.water) {
    const lp = mk(ctx.createBiquadFilter()); lp.type = 'lowpass'; lp.frequency.value = 1100; lp.Q.value = 7;
    const l = mk(ctx.createOscillator()); l.frequency.value = 3;
    const lg = mk(ctx.createGain()); lg.gain.value = 500; l.connect(lg); lg.connect(lp.frequency); l.start();
    head.connect(lp); head = lp;
  }
  if (v.flange) {
    const d = mk(ctx.createDelay(0.02)); d.delayTime.value = 0.004;
    const l = mk(ctx.createOscillator()); l.frequency.value = 0.8;
    const lg = mk(ctx.createGain()); lg.gain.value = 0.003; l.connect(lg); lg.connect(d.delayTime); l.start();
    const mix = mk(ctx.createGain()); head.connect(mix); head.connect(d); d.connect(mix); head = mix;
  }
  if (v.echo) {
    const d = mk(ctx.createDelay(1)); d.delayTime.value = 0.28;
    const fb = mk(ctx.createGain()); fb.gain.value = 0.45;
    const mix = mk(ctx.createGain());
    head.connect(mix); head.connect(d); d.connect(fb); fb.connect(d); d.connect(mix); head = mix; tail = 1.3;
  }
  head.connect(dest);
  return { tail, stop() { nodes.forEach(n => { try { if (n.stop) n.stop(); } catch (e) {} try { n.disconnect(); } catch (e) {} }); } };
}

let lastClip = null;
function playVoice(data, fresh, onDone) {
  if (fresh) lastClip = data;
  const v = VOICE();
  const pace = (parseFloat(S.pace) || 1.2) * (v.pace || 1);
  const st = stretch(data, v.pitch * pace, ctx.sampleRate);
  state = 'play';
  const buf = ctx.createBuffer(1, st.length, ctx.sampleRate);
  buf.getChannelData(0).set(st);
  const src = ctx.createBufferSource();
  src.buffer = buf; src.playbackRate.value = v.pitch;
  const chain = buildFx(v, src, talkGain);
  pose('talk', 0);
  src.onended = () => {
    setTimeout(() => {
      chain.stop(); if (cur === 'talk') pose(null);
      busyUntil = performance.now() + 450; state = stream ? 'listen' : 'off';
      if (onDone) onDone();
    }, chain.tail * 1000);
  };
  src.start();
}
window.__mishuPlay = d => playVoice(d, true); // test hook

/* ---------- synthesised sounds (all original) ---------- */
function env(g, t, a, peak, d) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d); }
function busy(sec) { busyUntil = Math.max(busyUntil, performance.now() + sec * 1000 + 450); }
const isBoy = () => S.who === 'boy';

function yay(opts = {}) {
  const t = ctx.currentTime + (opts.delay || 0), dur = opts.dur || 0.5, base = (opts.f || 520) * 0.7;
  const o = ctx.createOscillator(); o.type = 'sawtooth';
  o.frequency.setValueAtTime(base, t);
  o.frequency.exponentialRampToValueAtTime(base * 1.35, t + dur * 0.5);
  o.frequency.exponentialRampToValueAtTime(base * (opts.end || 1.1), t + dur);
  const g = ctx.createGain(); env(g, t, 0.04, opts.vol || 0.55, dur);
  const mix = ctx.createGain();
  for (const [a, b, q] of [[650, 850, 6], [1900, 2300, 9]]) {
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = q;
    f.frequency.setValueAtTime(a, t); f.frequency.linearRampToValueAtTime(b, t + dur);
    o.connect(f); f.connect(mix);
  }
  mix.connect(g); g.connect(voiceBus);
  o.start(t); o.stop(t + dur + 0.1); busy(dur + (opts.delay || 0));
}
function hum(sec) {
  const t = ctx.currentTime;
  const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = 300;
  const vib = ctx.createOscillator(); vib.frequency.value = 5; const vg = ctx.createGain(); vg.gain.value = 8;
  vib.connect(vg); vg.connect(o.frequency);
  const g = ctx.createGain(); env(g, t, 0.15, 0.4, sec);
  o.connect(g); g.connect(voiceBus); o.start(t); vib.start(t); o.stop(t + sec + 0.2); vib.stop(t + sec + 0.2); busy(sec);
}
function meow(opts = {}) {
  if (isBoy()) return yay(opts);
  const t = ctx.currentTime + (opts.delay || 0), dur = opts.dur || 0.6, base = opts.f || 520;
  const o = ctx.createOscillator(); o.type = 'sawtooth';
  o.frequency.setValueAtTime(base * 0.8, t);
  o.frequency.exponentialRampToValueAtTime(base * 1.5, t + dur * 0.35);
  o.frequency.exponentialRampToValueAtTime(base * (opts.end || 0.9), t + dur);
  const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.Q.value = 3;
  f1.frequency.setValueAtTime(700, t); f1.frequency.linearRampToValueAtTime(1600, t + dur * 0.4); f1.frequency.linearRampToValueAtTime(900, t + dur);
  const g = ctx.createGain(); env(g, t, 0.05, opts.vol || 0.6, dur);
  o.connect(f1); f1.connect(g); g.connect(voiceBus);
  o.start(t); o.stop(t + dur + 0.1); busy(dur + (opts.delay || 0));
}
function blip(f, t, dur, vol = 0.3, type = 'sine', dest = voiceBus) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
  const g = ctx.createGain(); env(g, t, 0.02, vol, dur);
  o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
  return o;
}
function giggleSnd() {
  const t = ctx.currentTime;
  for (let i = 0; i < 6; i++) { const o = blip(900 - i * 50, t + i * 0.13, 0.1, 0.35, 'triangle'); o.frequency.exponentialRampToValueAtTime(1300 - i * 60, t + i * 0.13 + 0.06); }
  busy(0.9);
}
function purr(sec = 1.6) {
  if (isBoy()) return hum(sec);
  const t = ctx.currentTime;
  const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = 52;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380;
  const g = ctx.createGain(); g.gain.value = 0;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 2.2;
  const lg = ctx.createGain(); lg.gain.value = 0.22;
  lfo.connect(lg); lg.connect(g.gain);
  const out = ctx.createGain(); env(out, t, 0.2, 0.9, sec);
  o.connect(lp); lp.connect(g); g.connect(out); out.connect(master);
  o.start(t); lfo.start(t); o.stop(t + sec + 0.3); lfo.stop(t + sec + 0.3); busy(sec);
}
function noise(t, dur, freq, q, vol, sweepTo) {
  const n = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
  const d = n.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const s = ctx.createBufferSource(); s.buffer = n;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = q; bp.frequency.setValueAtTime(freq, t);
  if (sweepTo) bp.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
  const g = ctx.createGain(); env(g, t, 0.02, vol, dur);
  s.connect(bp); bp.connect(g); g.connect(master); s.start(t);
}
function munch(n = 4) { const t = ctx.currentTime; for (let i = 0; i < n; i++) noise(t + i * 0.32, 0.12, 1800, 1.5, 0.5); busy(n * 0.32); }
function slurp(n = 3) { const t = ctx.currentTime; for (let i = 0; i < n; i++) noise(t + i * 0.42, 0.3, 500, 6, 0.6, 2200); busy(n * 0.42); }
function boing() { const t = ctx.currentTime; const o = blip(180, t, 0.35, 0.5, 'sine', master); o.frequency.exponentialRampToValueAtTime(700, t + 0.3); busy(0.4); }
function bonk() { const t = ctx.currentTime; const o = blip(320, t, 0.18, 0.5, 'square', master); o.frequency.exponentialRampToValueAtTime(90, t + 0.15); busy(0.3); }
function bang() { const t = ctx.currentTime; noise(t, 0.25, 900, 0.6, 0.45); const o = blip(140, t, 0.2, 0.35, 'sine', master); o.frequency.exponentialRampToValueAtTime(40, t + 0.2); busy(0.5); } // soft pop, never a loud startle
function brr() { const t = ctx.currentTime; for (let i = 0; i < 8; i++) blip(isBoy() ? 260 : 330, t + i * 0.07, 0.06, 0.35, 'sawtooth'); busy(0.7); }
function drumHit(t, low) {
  const o = blip(low ? 110 : 190, t, 0.2, 0.9, 'sine', master); o.frequency.exponentialRampToValueAtTime(45, t + 0.18);
  noise(t, 0.06, low ? 400 : 3000, 1, 0.35);
}
function inflate(sec) { noise(ctx.currentTime, sec, 300, 3, 0.25, 1500); busy(sec); }
function lullaby() {
  const t = ctx.currentTime + 0.1;
  [784, 659, 698, 587, 659, 523].forEach((f, i) => blip(f, t + i * 0.45, 0.5, 0.12, 'sine', master));
  busy(2.8);
}

const SONG = [ // original little tune: [semitones from C5, beats]
  [4,1],[7,1],[4,1],[0,1],[2,1],[4,1],[2,2],
  [0,1],[2,1],[4,1],[7,1],[9,1],[7,1],[4,2],
  [7,1],[4,1],[2,1],[0,1],[2,1],[4,1],[0,2]];
function song() {
  const beat = 0.28; let t = ctx.currentTime + 0.05;
  for (const [st, b] of SONG) {
    const f = 523.25 * Math.pow(2, st / 12), d = b * beat * 0.92;
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(f * 0.94, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.05);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 2.5; bp.frequency.setValueAtTime(900, t); bp.frequency.linearRampToValueAtTime(1500, t + d * 0.5);
    const g = ctx.createGain(); env(g, t, 0.03, 0.45, d);
    o.connect(bp); bp.connect(g); g.connect(voiceBus); o.start(t); o.stop(t + d + 0.05);
    blip(f / 2, t, d, 0.12, 'triangle', master);
    t += b * beat;
  }
  const total = t - ctx.currentTime; busy(total); return total;
}

/* ---------- poses ---------- */
const POSES = ['listen','talk','speak','ouch','sneeze','shy','peek','hug','earwig','ahh','toes','calm','glasses','hatbob','look','blink2','giggle','happy','jump','wave','eat','eat-done','play','sing','sleep','hot','shiver','blow'];
let cur = null, poseTimer = 0;
function pose(name, ms) {
  clearTimeout(poseTimer);
  kitty.classList.remove(...POSES);
  cur = name;
  if (name) kitty.classList.add(...name.split(' '));
  if (name && ms) poseTimer = setTimeout(() => pose(null), ms);
}
const busyPose = () => cur && cur !== 'listen' && cur !== 'sleep';
function locked() { return state === 'play' || talking || performance.now() < actUntil; }
function hold(sec) { actUntil = performance.now() + sec * 1000; }

const tbuf = new Uint8Array(512);
const mouthOpenEl = $('#mouthOpen');
function frame() {
  if (analyser && (cur === 'talk' || cur === 'sing')) {
    analyser.getByteTimeDomainData(tbuf);
    let s = 0; for (let i = 0; i < tbuf.length; i++) { const v = (tbuf[i] - 128) / 128; s += v * v; }
    const a = Math.min(1, Math.sqrt(s / tbuf.length) * 6);
    mouthOpenEl.style.transform = `scale(${0.8 + a * 0.35},${0.15 + a * 1.1})`;
  } else if (mouthOpenEl.style.transform) mouthOpenEl.style.transform = '';
  requestAnimationFrame(frame);
}
function blinkLoop() {
  if (cur !== 'sleep') { kitty.classList.add('blink'); setTimeout(() => kitty.classList.remove('blink'), 140); }
  setTimeout(blinkLoop, 2000 + Math.random() * 3500);
}
function look(x, y) {
  const r = kitty.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height * 0.36;
  const dx = Math.max(-1, Math.min(1, (x - cx) / (r.width / 2))), dy = Math.max(-1, Math.min(1, (y - cy) / (r.height / 2)));
  const m = isBoy() ? 4 : 8;   // the boy's eyes must stay inside his glasses
  $$('.pupil').forEach(p => p.style.transform = `translate(${dx * m}px,${dy * m}px)`);
}

/* ---------- effects ---------- */
function anchor(el) { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
const mouthPt = () => anchor($('#mouthAnchor'));
// One small, calm reaction only: no cascades of hearts/stars to chase.
function burst(emoji, x, y) {
  for (let i = 0; i < 1; i++) {
    const s = document.createElement('span');
    s.className = 'pop'; s.textContent = Array.isArray(emoji) ? emoji[i % emoji.length] : emoji;
    s.style.left = (x + (Math.random() - 0.5) * 80) + 'px'; s.style.top = (y + (Math.random() - 0.5) * 40) + 'px';
    s.style.setProperty('--dx', ((Math.random() - 0.5) * 120) + 'px');
    s.style.animationDelay = (i * 0.09) + 's';
    s.addEventListener('animationend', () => s.remove());
    fx.appendChild(s);
  }
}
function item(emoji, x, y, size = 64) {
  const s = document.createElement('div'); s.className = 'big-item'; s.textContent = emoji;
  s.style.left = x + 'px'; s.style.top = y + 'px'; s.style.fontSize = size + 'px';
  fx.appendChild(s); return s;
}
function flyTo(emoji, done) {
  const m = mouthPt();
  const s = document.createElement('div'); s.className = 'fly'; s.textContent = emoji;
  s.style.left = (window.innerWidth / 2) + 'px'; s.style.top = (window.innerHeight - 70) + 'px';
  fx.appendChild(s);
  requestAnimationFrame(() => requestAnimationFrame(() => { s.style.left = m.x + 'px'; s.style.top = (m.y + 30) + 'px'; s.style.transform = 'translate(-50%,-50%) scale(.8)'; }));
  setTimeout(() => done(s), 650);
}

/* ---------- places ---------- */
function setWorld(i) {
  P.world = Math.max(0, Math.min(WORLDS.length - 1, i | 0)); save();
  const w = WORLDS[P.world];
  document.body.dataset.world = w.id;
  const dec = $('#decor'); dec.innerHTML = '';
  for (const [e, l, t, sz] of w.decor) {
    const s = document.createElement('span'); s.textContent = e;
    s.addEventListener('pointerdown', ev => { ev.stopPropagation(); nameThing(e, ev.clientX, ev.clientY); });
    s.style.left = l + '%'; s.style.top = t + '%'; s.style.fontSize = sz + 'px'; s.style.animationDelay = rnd(0, 3) + 's';
    dec.appendChild(s);
  }
}
// Tap things around Mishu: Mishu names them (new words, no prizes).
const NAMES = {
  '🌳': ['a tree', 'Trees are tall and green.'], '🌷': ['a tulip', 'A pretty pink flower.'], '🌼': ['a daisy', 'A little yellow flower.'],
  '🌻': ['a sunflower', 'It looks at the sun.'], '☀️': ['the sun', 'The sun keeps us warm.'], '☁️': ['a cloud', 'Clouds float in the sky.'],
  '🌴': ['a palm tree', 'Coconuts grow on it.'], '⛵': ['a boat', 'The boat sails on the water.'], '🐚': ['a seashell', 'You can hear the sea in it.'],
  '🦀': ['a crab', 'Crabs walk sideways. Snip snap!'], '🪐': ['a planet', 'It has a ring around it.'], '🌙': ['the moon', 'We see the moon at night.'],
  '🚀': ['a rocket', 'Three, two, one, blast off!'], '🌍': ['the Earth', 'That is our home.'], '🎈': ['a balloon', 'Balloons float up, up, up.'],
  '🧁': ['a cupcake', 'Yummy! But only a little bit.'], window: ['the window', 'I can see the sun outside.'],
};
const namedAt = {};
async function nameThing(key, x, y) {
  if (!ctx || locked() || learnOn) return;
  wake(); look(x, y);
  const n = NAMES[key]; if (!n) return;
  const first = !namedAt[key]; namedAt[key] = true;
  hold(1);
  await say(`Look! That is ${n[0]}.`, 0.85, 'look');
  if (first) await say(n[1], 0.85, 'happy');
}
function openMap() {
  closeTray();
  const box = $('#worlds'); box.innerHTML = '';
  WORLDS.forEach((w, i) => {
    const b = document.createElement('button'); b.textContent = w.icon;
    if (i === P.world) b.classList.add('here');
    b.onclick = () => {
      $('#map').hidden = true; setWorld(i); if (ctx) { boing(); pose('jump happy', 800); }
    };
    box.appendChild(b);
  });
  $('#map').hidden = false;
}

/* ---------- trays: food, toys, hats, voices ---------- */
let trayName = null;
function closeTray() { $('#tray').hidden = true; trayName = null; $$('#toys button').forEach(b => b.classList.remove('open')); }
function openTray(name) {
  if (trayName === name) return closeTray();
  closeTray(); trayName = name;
  const inner = $('#tray .tray-inner'); inner.innerHTML = '';
  let items = [];
  if (name === 'food') items = [['🥛', 'milk'], [isBoy() ? '🍪' : '🐟', 'fish'], ['🍌', 'banana'], ['🍦', 'icecream'], ['🎂', 'cake'], ['🌶️', 'chili']];
  if (name === 'toys') items = [[isBoy() ? '⚽' : '🧶', 'yarn'], ['🥁', 'drum'], ['🪶', 'feather'], ['🎈', 'balloon'], ['🎵', 'song']];
  if (name === 'dress' || name.startsWith('dress:')) return openDress(name.split(':')[1] || 'hat');
  if (name === 'voices') items = VOICES.map(v => [v.icon, 'voice:' + v.id, VOICE().id === v.id]);
  for (const [emoji, act, sel] of items) {
    const b = document.createElement('button'); b.textContent = emoji;
    if (sel) b.classList.add('sel');
    b.onclick = () => { closeTray(); doAct(act); };
    inner.appendChild(b);
  }
  $('#tray').hidden = false;
  const btn = document.querySelector(`[data-tray="${name}"]`); if (btn) btn.classList.add('open');
}

function doAct(act) {
  if (!ctx) return;
  wake();
  if (act.startsWith('voice:')) return setVoice(act.slice(6));
  if (locked()) return;
  ACTS[act]();
}
/* ---------- dress-up wardrobe ---------- */
// '' = nothing; for the boy, eyes 'off' takes his own glasses off.
const DRESS = {
  hat:  { tab: '🎩', items: ['🎀', '🎩', '👒', '👑', '🧢', '🎓', '🪖'], line: { '🎀': 'A pretty bow!', '🎩': 'A tall top hat. How fancy!', '👒': 'A sun hat for the beach!', '👑': 'A crown! I am a king today.', '🧢': 'My cool cap!', '🎓': 'A graduation hat. I am so clever!', '🪖': 'A safety helmet. Safety first!' } },
  eyes: { tab: '🕶️', items: ['🕶️', '🥽', '👓'], line: { '🕶️': 'Sunglasses! I look so cool.', '🥽': 'Goggles for swimming!', '👓': 'New glasses! I can see you!', off: 'No glasses today!' } },
  neck: { tab: '🎀', items: ['🎀', '🧣', '📿', '👔', '🏵️'], line: { '🎀': 'A bow tie! So smart.', '🧣': 'A warm scarf. Cosy!', '📿': 'A shiny necklace!', '👔': 'A tie, like Papa!', '🏵️': 'A pretty flower!' } },
  hold: { tab: '🧸', items: ['🌸', '🧸', '🎈', '🍭', '🪁', '📚', '🌂'], line: { '🌸': 'A flower for you!', '🧸': 'My teddy bear. I love teddy.', '🎈': 'My red balloon!', '🍭': 'A lollipop. Just a little lick!', '🪁': 'My kite! Whoosh!', '📚': 'I love reading books.', '🌂': 'My umbrella for the rain.' } },
};
function dressNow() { return P.dress || (P.dress = { hat: P.hat || '', eyes: '', neck: '', hold: '' }); }
function paintDress() {
  const d = dressNow();
  $('#hat').textContent = d.hat;
  $('#eyewear').textContent = d.eyes === 'off' ? '' : d.eyes;
  $('#neckwear').textContent = d.neck;
  $('#held').textContent = d.hold;
  kitty.classList.toggle('no-glasses', isBoy() && (d.eyes === 'off' || (d.eyes && d.eyes !== 'off')));
}
function openDress(cat) {
  closeTray(); trayName = 'dress';
  const inner = $('#tray .tray-inner'); inner.innerHTML = '';
  const tabs = document.createElement('div'); tabs.className = 'tabs';
  for (const k of Object.keys(DRESS)) {
    const b = document.createElement('button'); b.textContent = DRESS[k].tab; if (k === cat) b.classList.add('sel');
    b.onclick = e => { e.stopPropagation(); openDress(k); };
    tabs.appendChild(b);
  }
  inner.appendChild(tabs);
  const d = dressNow();
  const opts = [''].concat(cat === 'eyes' && isBoy() ? ['off'] : [], DRESS[cat].items);
  for (const it of opts) {
    const b = document.createElement('button');
    b.textContent = it === '' ? (cat === 'eyes' && isBoy() ? '👦🏽' : '🚫') : it === 'off' ? '🙈' : it;
    if (d[cat] === it) b.classList.add('sel');
    b.onclick = () => { closeTray(); wear(cat, it); };
    inner.appendChild(b);
  }
  $('#tray').hidden = false; $('[data-tray="dress"]').classList.add('open');
}
function wear(cat, it) {
  dressNow()[cat] = it; save(); paintDress();
  if (!ctx) return;
  wake(); boing();
  const line = it === '' ? (cat === 'eyes' && isBoy() ? 'My own glasses again!' : 'All gone!') : DRESS[cat].line[it];
  say(line || 'Do you like it?', 0.85, cat === 'hat' ? 'hatbob happy' : 'happy');
}
function setVoice(id) {
  P.voice = id; save(); $('#voiceIcon').textContent = VOICE().icon;
  if (state === 'play') return;
  if (lastClip) playVoice(lastClip, false);
  else { meow({ f: 600, dur: 0.5 }); pose('happy', 800); }
}

const ACTS = {
  milk() {
    hold(3.4);
    flyTo('🥛', s => {
      pose('eat'); slurp(3);
      setTimeout(() => { s.remove(); pose('eat-done happy', 1600); purr(1.2); say(pick(['Yummy milk!', 'Milk makes me strong!', 'Gulp, gulp. All gone!']), 0.85, 'happy'); const m = mouthPt(); burst(['💗', '🥛'], m.x, m.y - 40, 5); }, 1300);
    });
  },
  fish() { eatThing(isBoy() ? '🍪' : '🐟', () => { say(isBoy() ? 'Crunchy cookie! Yum!' : 'Fishy fish! My favourite!', 0.85, 'happy'); return ['😋']; }); },
  banana() { eatThing('🍌', () => { say('Banana! Soft and sweet.', 0.85, 'happy'); return ['🍌']; }); },
  cake() { eatThing('🎂', () => { say('Yum, cake! Just a little piece.', 0.85, 'happy'); return ['💖']; }); },
  icecream() {
    hold(4);
    flyTo('🍦', s => {
      pose('eat'); slurp(2);
      setTimeout(() => {
        s.remove(); pose('shiver', 1500); brr(); const m = mouthPt(); burst('❄️', m.x, m.y - 80, 6);
        setTimeout(() => { say('Brrr! So cold! Ice cream is cold.', 0.85, 'happy'); }, 1600);
      }, 900);
    });
  },
  chili() {
    hold(4.4);
    flyTo('🌶️', s => {
      pose('eat'); munch(2);
      setTimeout(() => {
        s.remove(); pose('hot', 2000); say('Hot, hot, hot! Spicy! Water please!', 0.9, 'hot');
        let k = 0; const iv = setInterval(() => { const m = mouthPt(); burst('🔥', m.x, m.y, 2); if (++k > 5) clearInterval(iv); }, 300);
        setTimeout(() => { flyTo('🥛', g => { pose('eat'); slurp(2); setTimeout(() => { g.remove(); pose('happy', 900); }, 800); }); }, 2000);
      }, 700);
    });
  },
  yarn() {
    hold(3.4);
    const r = kitty.getBoundingClientRect();
    const y = r.bottom - r.height * 0.1;
    const b = document.createElement('div'); b.className = 'yarn spin'; b.textContent = isBoy() ? '⚽' : '🧶';
    b.style.left = '-60px'; b.style.top = y + 'px'; fx.appendChild(b);
    requestAnimationFrame(() => requestAnimationFrame(() => b.style.left = (r.left + r.width * 0.5) + 'px'));
    setTimeout(() => {
      pose('play'); b.classList.remove('spin');
      let n = 0; const t = setInterval(() => { boing(); b.style.top = (y - (n % 2 ? 0 : 50)) + 'px'; if (++n >= 5) clearInterval(t); }, 300);
      setTimeout(() => {
        b.style.top = y + 'px'; b.classList.add('spin'); b.style.left = (window.innerWidth + 80) + 'px';
        say(isBoy() ? 'Kick! Goal!' : 'Catch the ball! Got it!', 0.85, 'happy');
        setTimeout(() => b.remove(), 800);
      }, 1700);
    }, 720);
  },
  drum() {
    hold(3.2);
    const r = kitty.getBoundingClientRect();
    const d = item('🥁', r.left + r.width / 2, r.top + r.height * 0.8, 90);
    pose('play');
    const t = ctx.currentTime + 0.05;
    [1, 0, 0, 1, 0, 0, 1, 0, 1, 1].forEach((low, i) => {
      drumHit(t + i * 0.24, low);
      setTimeout(() => { d.style.transform = 'translate(-50%,-50%) scale(1.15)'; setTimeout(() => d.style.transform = '', 100); }, i * 240 + 50);
    });
    busy(2.6);
    setTimeout(() => { d.remove(); say('Boom, boom, boom! I can drum!', 0.85, 'happy'); burst(['🎶', '⭐'], r.left + r.width / 2, r.top + r.height * 0.5, 4); }, 2500);
  },
  feather() {
    hold(2.8);
    const r = kitty.getBoundingClientRect();
    const f = item('🪶', r.left + r.width / 2, r.top + r.height * 0.78, 70);
    let k = 0; const iv = setInterval(() => { f.style.transform = `translate(-50%,-50%) rotate(${k++ % 2 ? 30 : -30}deg)`; }, 140);
    pose('giggle'); giggleSnd(); setTimeout(giggleSnd, 900);
    setTimeout(() => { clearInterval(iv); f.remove(); say('Ha ha! Feathers tickle!', 0.85, 'happy'); burst(['😆', '💗'], r.left + r.width / 2, r.top + r.height * 0.6, 4); }, 2000);
  },
  balloon() {
    hold(4.2);
    const m = mouthPt();
    const b = item('🎈', m.x, m.y + 10, 30);
    pose('blow'); inflate(1.8);
    let sz = 30; const iv = setInterval(() => { sz += 7; b.style.fontSize = sz + 'px'; b.style.top = (m.y + 10 - sz * 0.35) + 'px'; }, 70);
    setTimeout(() => {
      clearInterval(iv); b.remove(); bang(); burst(['💥', '✨'], m.x, m.y - 50, 5);
      pose('ouch', 800);
      setTimeout(() => { giggleSnd(); say('Pop! Oh no, it popped! Silly balloon.', 0.85, 'giggle'); }, 850);
    }, 1900);
  },
  song() {
    pose('sing', 0);
    const total = song(); hold(total);
    const r = kitty.getBoundingClientRect();
    const ni = setInterval(() => burst(['🎵', '🎶'], r.left + r.width * (0.25 + Math.random() * 0.5), r.top + r.height * 0.2, 1), 450);
    setTimeout(() => { clearInterval(ni); say('La la la! I love to sing.', 0.85, 'happy'); }, total * 1000);
  },
};
function eatThing(emoji, after) {
  hold(3.2);
  flyTo(emoji, s => {
    pose('eat'); munch(4); let k = 0;
    const shrink = setInterval(() => { s.style.transform = `translate(-50%,-50%) scale(${0.8 - (++k) * 0.18})`; }, 320);
    setTimeout(() => { clearInterval(shrink); s.remove(); pose('eat-done happy', 1500); const m = mouthPt(); burst(after(), m.x, m.y - 40, 4); }, 1300);
  });
}


/* ---------- sleep (idle or lights off) ---------- */
let zzzTimer = 0, sleeping = false;
function startSleep(lightsOff) {
  closeTray(); sleeping = true;
  if (lightsOff) { $('#night').hidden = false; lullaby(); }
  pose('sleep', 0);
  clearInterval(zzzTimer);
  zzzTimer = setInterval(() => {
    const m = mouthPt();
    const z = document.createElement('span'); z.className = 'zzz'; z.textContent = 'z';
    z.style.left = (m.x + 70) + 'px'; z.style.top = (m.y - 120) + 'px'; z.style.setProperty('--dx', '40px');
    z.addEventListener('animationend', () => z.remove()); fx.appendChild(z);
  }, 1200);
}
function wake() {
  lastActive = performance.now();
  if (!sleeping) return;
  sleeping = false; clearInterval(zzzTimer); $('#night').hidden = true;
  if (ctx) meow({ f: 380, dur: 0.9, end: 0.7 });
  pose('jump happy', 900);
}
setInterval(() => {
  if (state !== 'off' && !sleeping && cur === null && !learnOn && performance.now() - lastActive > 60000) startSleep(false);
}, 2000);
$('#night').addEventListener('pointerdown', e => { e.stopPropagation(); wake(); });

/* ---------- touching the character ---------- */
/* Each place has a few lines that take turns IN ORDER (no random prizes).
   p = pose, s = sound, e = one small emoji, t = what Mishu says. */
const sneezeSnd = () => { const t = ctx.currentTime; noise(t + 0.45, 0.25, 1800, 0.8, 0.5); busy(0.8); };
const kissSnd = () => { const t = ctx.currentTime; const o = blip(900, t, 0.08, 0.3, 'sine', master); o.frequency.exponentialRampToValueAtTime(1800, t + 0.07); };
const REACT = {
  head: [
    { p: 'happy', s: () => purr(1.2), t: 'Aww, pat pat. I like that!' },
    { p: 'happy', s: () => purr(1.2), t: 'Gentle pats. Thank you!' },
    { p: 'happy', e: '💗', t: 'Mmm, so nice.' },
  ],
  belly: [
    { p: 'giggle', s: giggleSnd, t: 'Hee hee hee! That tickles!' },
    { p: 'giggle', s: giggleSnd, t: 'Ha ha ha! My tummy is ticklish!' },
    { p: 'giggle', s: giggleSnd, t: 'Ho ho! Stop it, stop it!' },
    { p: 'happy', s: () => purr(1.5), t: 'Mmm. My tummy is full and happy.' },
  ],
  tail: [
    { p: 'jump', s: boing, e: '❗', t: 'No no no! Not my tail!' },
    { p: 'ouch', t: 'Hey! That is my tail!' },
    { p: 'wave', t: 'Okay, okay. Gently, please.' },
    { p: 'happy', t: 'Swish, swish! Look, my tail can wiggle.' },
  ],
  nose: [
    { p: 'sneeze', s: sneezeSnd, t: 'Ah... ah... achoo!' },
    { p: 'happy', t: 'Boop! You touched my nose!' },
    { p: 'sneeze', s: sneezeSnd, t: 'Ah... choo! Bless me!' },
    { p: 'happy', t: 'Where is your nose? Touch your nose!' },
  ],
  ear: [
    { p: 'earwig', t: 'Hey, that is my ear!' },
    { p: 'earwig', t: 'I can hear you! Can you hear me?' },
    { p: 'earwig', t: 'Wiggle, wiggle, go my ears!' },
    { p: 'happy', t: 'Where are your ears? Touch your ears!' },
  ],
  eyes: [
    { p: 'peek', t: 'Oops! I can not see! Where are you?', after: () => say('Peekaboo! I see you!', 0.85, 'happy') },
    { p: 'blink2', t: 'Blink, blink!' },
    { p: 'happy', t: 'These are my eyes. Where are your eyes?' },
  ],
  glasses: [
    { p: 'glasses', t: 'Hey, my glasses!' },
    { p: 'happy', t: 'My glasses help me see you!' },
    { p: 'peek', t: 'Where did you go?', after: () => say('Peekaboo! There you are!', 0.85, 'happy') },
  ],
  cheek: [
    { p: 'shy', t: 'Hee hee, you make me shy!' },
    { p: 'shy', s: kissSnd, e: '💋', t: 'Mwah! A kiss for you!' },
    { p: 'shy', t: 'My cheeks are soft and squishy!' },
  ],
  mouth: [
    { p: 'ahh', t: 'Aaaah! Like at the doctor!' },
    { p: 'ahh', t: 'Yum yum? Is it food time?' },
    { p: 'happy', t: 'This is my mouth. I use it to talk to you!' },
  ],
  whiskers: [
    { p: 'sneeze', s: sneezeSnd, t: 'Hee hee! My whiskers! Achoo!' },
    { p: 'happy', t: 'Whiskers help me feel things.' },
  ],
  pawL: [
    { p: 'wave happy', t: 'High five!' },
    { p: 'wave happy', t: 'Hello, hello!' },
    { p: 'happy', t: 'One, two, three. Clap with me!' },
  ],
  pawR: [
    { p: 'wave happy', t: 'Hi! Wave, wave!' },
    { p: 'wave happy', t: 'Thumbs up! Good job!' },
    { p: 'wave happy', t: 'Bye bye! Just kidding, I am still here!' },
  ],
  feet: [
    { p: 'toes giggle', s: giggleSnd, t: 'Ha ha! My toes are ticklish!' },
    { p: 'toes', t: 'Wiggle wiggle toes!' },
    { p: 'jump happy', s: boing, t: 'Jump, jump! Can you jump too?' },
  ],
  hat: [
    { p: 'hatbob happy', t: 'Do you like my hat?' },
    { p: 'hatbob', t: 'Hold on, hat! Do not fly away!' },
  ],
  hug: [
    { p: 'hug happy', s: () => purr(1.6), e: '💗', t: 'Big hug! I love you.' },
    { p: 'hug happy', s: () => purr(1.6), t: 'Squeeze! You give the best hugs.' },
  ],
};
const reactAt = {};
async function react(zone, x, y) {
  if (zone === 'eyes' && isBoy() && (reactAt.eyes || 0) % 2 === 1) zone = 'glasses';
  if (zone === 'tail' && isBoy()) zone = 'feet';
  const list = REACT[zone]; if (!list) return;
  const i = (reactAt[zone] || 0) % list.length; reactAt[zone] = i + 1;
  if (zone === 'glasses') reactAt.eyes = (reactAt.eyes || 0) + 1;
  const r = list[i];
  hold(30);                       // finish this reaction before the next one
  if (r.s && ctx) r.s();
  if (r.e) burst(r.e, x, y - 20);
  await say(r.t, 0.85, r.p);
  if (r.after) { await new Promise(res => setTimeout(res, 700)); await r.after(); }
  hold(0.3);
}

/* Too many fast taps → Mishu calmly slows things down (no reward for spamming). */
let tapTimes = [], calmUntil = 0;
async function calmDown() {
  calmUntil = performance.now() + 9000;
  await say('Whoa, so many taps! Let us take a big breath.', 0.8, 'calm');
  await say('Breathe in...', 0.7, 'calm');
  await new Promise(r => setTimeout(r, 1500));
  await say('And out. Ahhh. Nice and slow.', 0.7, 'calm');
}

let down = null, lastPet = 0;
function touchZone(zone, x, y) {
  wake();
  const now = performance.now();
  if (now < calmUntil) return;
  tapTimes = tapTimes.filter(t => now - t < 8000); tapTimes.push(now);
  if (tapTimes.length > 10) { tapTimes = []; calmDown(); return; }
  if (locked()) return;
  react(zone, x, y);
}
const PETS = ['Mmm, so soft.', 'That feels nice.', 'Purr. I like gentle hands.'];
let petAt = 0;
function pet(x, y) {
  const now = performance.now();
  if (now - lastPet < 2500 || locked() || now < calmUntil) return;
  lastPet = now; wake();
  purr(1.3); burst('💗', x, y - 20);
  say(PETS[petAt++ % PETS.length], 0.85, 'happy');
}
let hugTimer = 0;
kitty.addEventListener('pointerdown', e => {
  closeTray(); look(e.clientX, e.clientY);
  const z = e.target.closest('[data-zone]');
  down = { x: e.clientX, y: e.clientY, zone: z && z.dataset.zone, moved: 0 };
  clearTimeout(hugTimer);
  const d = down;
  hugTimer = setTimeout(() => {   // press and hold = hug
    if (down !== d || d.moved > 20 || d.petted) return;
    d.hugged = true; wake();
    if (!locked() && performance.now() >= calmUntil) react('hug', d.x, d.y);
  }, 800);
});
kitty.addEventListener('pointermove', e => {
  look(e.clientX, e.clientY);
  if (!down) return;
  down.moved += Math.hypot(e.clientX - down.x, e.clientY - down.y); down.x = e.clientX; down.y = e.clientY;
  if (down.moved > 120) { down.moved = 0; down.petted = true; pet(e.clientX, e.clientY); }
});
['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => kitty.addEventListener(ev, e => {
  if (!down) return;
  clearTimeout(hugTimer);
  if (ev === 'pointerup' && !down.petted && !down.hugged && down.moved < 20 && down.zone) touchZone(down.zone, e.clientX, e.clientY);
  down = null;
}));
document.addEventListener('pointermove', e => { if (!down) look(e.clientX, e.clientY); });

/* ---------- wiring ---------- */
$$('[data-tray]').forEach(b => b.addEventListener('click', () => { if (ctx) { wake(); openTray(b.dataset.tray); } }));
voiceBtn.addEventListener('click', () => { if (ctx) openTray('voices'); });
$('#learnBtn').addEventListener('click', () => { if (ctx && !learnOn) { wake(); openLearnMenu(); } });
$('#sleepBtn').addEventListener('click', () => { if (!ctx || learnOn) return; if (sleeping) wake(); else { hold(1); startSleep(true); } });
$('#mapBtn').addEventListener('click', openMap);
$('#mapClose').addEventListener('click', () => $('#map').hidden = true);
$('#room').addEventListener('pointerdown', closeTray);
$('.window').addEventListener('pointerdown', e => nameThing('window', e.clientX, e.clientY));
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('dblclick', e => e.preventDefault());
document.addEventListener('contextmenu', e => e.preventDefault());

let wakeLock = null;
async function keepAwake() { try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {} }

function setWho(w) {
  S.who = w === 'boy' ? 'boy' : 'cat'; save();
  kitty.classList.toggle('as-boy', isBoy());
  $('#swap').textContent = isBoy() ? '🐱' : '👦🏽';
  paintDress();
}
$('#swap').addEventListener('click', () => {
  if (!ctx || locked() || learnOn) return;
  wake(); closeTray(); setWho(isBoy() ? 'cat' : 'boy');
  pose('jump', 750); meow({ f: 600, dur: 0.5 });
});

$$('.go').forEach(btn => btn.addEventListener('click', async () => {
  setWho(btn.dataset.who);
  const msg = $('#startMsg');
  try {
    if (!ctx) initAudio();
    await ctx.resume();
    if (!stream || stream.getAudioTracks().every(t => t.readyState === 'ended')) await initMic();
    else state = 'listen';
    $('#start').hidden = true;
    playing = true; tickLast = performance.now();
    unlockSpeech();
  } catch (err) {
    msg.innerHTML = 'I can\'t hear you yet. To let me listen, a grown-up can allow the <b>Microphone</b> in iPhone Settings → Apps → Safari → Microphone. <br><br>Tap a friend again to play without talking.';
    if (msg.dataset.tried) { $('#start').hidden = true; state = 'off'; playing = true; tickLast = performance.now(); unlockSpeech(); }
    msg.dataset.tried = '1';
  }
  keepAwake();
  meow({ f: 560, dur: 0.6 }); pose('happy wave', 1200);
  const h = new Date().getHours();
  const part = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  setTimeout(() => say(isBoy() ? `${part}! It's me! Talk to me and I will say it back.` : `${part}! I am Mishu. Talk to me and I will say it back.`, 0.85, 'happy wave'), 800);
}));

document.addEventListener('visibilitychange', () => {
  if (!ctx) return;
  if (document.hidden) { ctx.suspend(); }
  else {
    keepAwake();
    const dead = stream && stream.getAudioTracks().every(t => t.readyState === 'ended');
    if (dead) { state = 'off'; $('#start').hidden = false; }
    else ctx.resume();
  }
});
document.addEventListener('pointerdown', () => { if (ctx && ctx.state !== 'running' && !document.hidden) ctx.resume(); });

/* ---------- Mishu speaks (iPhone's built-in voice, works offline) ---------- */
function pickTtsVoice() {
  if (!('speechSynthesis' in window)) return null;
  const en = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang));
  const want = isBoy() ? ['Rishi', 'Daniel', 'Aaron', 'Arthur'] : ['Veena', 'Samantha', 'Karen', 'Tessa', 'Moira'];
  return en.find(v => v.lang === 'en-IN' && want.some(n => v.name.includes(n)))
      || en.find(v => want.some(n => v.name.includes(n)))
      || en.find(v => v.lang === 'en-IN') || en[0] || null;
}
function unlockSpeech() { try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch (e) {} }
function say(text, rate = 0.8, withPose) {
  return new Promise(res => {
    if (!('speechSynthesis' in window)) { setTimeout(res, 600 + text.length * 50); return; }
    const u = new SpeechSynthesisUtterance(text);
    const v = pickTtsVoice(); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-IN';
    u.rate = rate; u.pitch = isBoy() ? 1.35 : 1.6; u.volume = 1;
    talking = true; pose(withPose ? withPose + ' speak' : 'speak', 0);
    let done = false;
    const fin = () => { if (done) return; done = true; talking = false; if (cur && cur.split(' ').includes('speak')) pose(null); busyUntil = performance.now() + 500; res(); };
    u.onend = fin; u.onerror = fin;
    setTimeout(fin, 2500 + text.length * 140); // safety net if the end event never comes
    speechSynthesis.speak(u);
  });
}
function listenFor(ms) {
  return new Promise(res => {
    if (!stream || S.mic !== 'on') { setTimeout(() => res(null), 1500); return; }
    pose('listen', 0);
    const check = () => {
      if (!heardHook) return;
      if (state === 'record') { setTimeout(check, 400); return; }
      heardHook = null; if (cur === 'listen') pose(null); res(null);
    };
    heardHook = d => { if (cur === 'listen') pose(null); res(d); };
    setTimeout(check, ms);
  });
}
const playBack = d => new Promise(res => playVoice(d, false, res));

/* ---------- Learn corner: ABC, counting, rhymes (no points, no prizes) ---------- */
const ABC = [['A','apple','🍎'],['B','ball','⚽'],['C','cat','🐱'],['D','dog','🐶'],['E','elephant','🐘'],['F','fish','🐟'],['G','grapes','🍇'],['H','house','🏠'],['I','ice cream','🍦'],['J','juice','🧃'],['K','kite','🪁'],['L','lion','🦁'],['M','mango','🥭'],['N','nest','🪺'],['O','orange','🍊'],['P','parrot','🦜'],['Q','queen','👸'],['R','rabbit','🐰'],['S','sun','☀️'],['T','tiger','🐯'],['U','umbrella','☂️'],['V','van','🚐'],['W','watch','⌚'],['X','Xmas tree','🎄'],['Y','yo-yo','🪀'],['Z','zebra','🦓']];
const NUM = ['zero','one','two','three','four','five','six','seven','eight','nine','ten'];
const THINGS = [['🍎','apples'],['🍌','bananas'],['🐟','fish'],['🚗','cars'],['🎈','balloons'],['🐶','puppies'],['🌸','flowers'],['🦆','ducks'],['🥭','mangoes'],['🐘','elephants']];
// Traditional rhymes, centuries old and free to use.
const RHYMES = [
  { icon: '⭐', title: 'Twinkle, twinkle, little star', lines: ['Twinkle, twinkle, little star,', 'How I wonder what you are!', 'Up above the world so high,', 'Like a diamond in the sky.', 'Twinkle, twinkle, little star,', 'How I wonder what you are!'] },
  { icon: '🐑', title: 'Baa, baa, black sheep', lines: ['Baa, baa, black sheep,', 'Have you any wool?', 'Yes sir, yes sir,', 'Three bags full!', 'One for the master,', 'And one for the dame,', 'And one for the little boy', 'Who lives down the lane.'] },
  { icon: '🥚', title: 'Humpty Dumpty', lines: ['Humpty Dumpty sat on a wall,', 'Humpty Dumpty had a great fall.', "All the king's horses and all the king's men", "Couldn't put Humpty together again."] },
  { icon: '🪣', title: 'Jack and Jill', lines: ['Jack and Jill went up the hill', 'To fetch a pail of water.', 'Jack fell down and broke his crown,', 'And Jill came tumbling after.'] },
  { icon: '🕰️', title: 'Hickory, dickory, dock', lines: ['Hickory, dickory, dock,', 'The mouse ran up the clock.', 'The clock struck one,', 'The mouse ran down,', 'Hickory, dickory, dock.'] },
  { icon: '🚣', title: 'Row, row, row your boat', lines: ['Row, row, row your boat,', 'Gently down the stream.', 'Merrily, merrily, merrily, merrily,', 'Life is but a dream.'] },
  { icon: '🐏', title: 'Mary had a little lamb', lines: ['Mary had a little lamb,', 'Its fleece was white as snow.', 'And everywhere that Mary went,', 'The lamb was sure to go.'] },
  { icon: '🐄', title: 'Hey diddle diddle', lines: ['Hey diddle diddle,', 'The cat and the fiddle,', 'The cow jumped over the moon.', 'The little dog laughed to see such fun,', 'And the dish ran away with the spoon.'] },
  { icon: '🌧️', title: 'Rain, rain, go away', lines: ['Rain, rain, go away,', 'Come again another day.', 'Little Johnny wants to play.', 'Rain, rain, go away.'] },
  { icon: '🧁', title: 'Pat-a-cake', lines: ["Pat-a-cake, pat-a-cake, baker's man,", 'Bake me a cake as fast as you can.', 'Roll it, and pat it, and mark it with B,', 'And put it in the oven for baby and me.'] },
];
const PRAISE = ['Well done!', 'Lovely try!', 'You said it!', 'Nice talking!', 'Very good!'];

let learnTok = 0, nextRes = null;
const card = $('#learnCard');
function showCard(html) { card.innerHTML = html; card.hidden = false; }
function startLearn() {
  closeTray(); wake(); learnOn = true; hold(0);
  $('#toys').hidden = true; $('#learnBar').hidden = false;
  return ++learnTok;
}
function endLearn() {
  learnTok++; learnOn = false; heardHook = null; nextRes = null;
  try { speechSynthesis.cancel(); } catch (e) {}
  talking = false; card.hidden = true; card.innerHTML = '';
  $('#learnBar').hidden = true; $('#toys').hidden = false;
  pose('happy', 800);
}
const alive = tok => tok === learnTok && learnOn;
// The child sets the pace: ▶️ next, 🔁 again. Moves on by itself after a calm pause.
function waitNext(ms = 7000) {
  return new Promise(res => { nextRes = res; setTimeout(() => { if (nextRes === res) { nextRes = null; res('next'); } }, ms); });
}
$('#lNext').addEventListener('click', () => { if (nextRes) { const r = nextRes; nextRes = null; r('next'); } });
$('#lAgain').addEventListener('click', () => { if (nextRes) { const r = nextRes; nextRes = null; r('again'); } });
$('#lClose').addEventListener('click', endLearn);

function openLearnMenu() {
  closeTray(); trayName = 'learn';
  const inner = $('#tray .tray-inner'); inner.innerHTML = '';
  for (const [emoji, fn] of [['🔤', runABC], ['🔢', runCount], ['🎶', openRhymes]]) {
    const b = document.createElement('button'); b.textContent = emoji; b.className = 'wide';
    b.onclick = () => { closeTray(); fn(); };
    inner.appendChild(b);
  }
  $('#tray').hidden = false; $('#learnBtn').classList.add('open');
}
function openRhymes() {
  trayName = 'rhymes';
  const inner = $('#tray .tray-inner'); inner.innerHTML = '';
  RHYMES.forEach((r, i) => {
    const b = document.createElement('button'); b.textContent = r.icon; b.setAttribute('aria-label', r.title);
    b.onclick = () => { closeTray(); runRhyme(i); };
    inner.appendChild(b);
  });
  $('#tray').hidden = false;
}

async function runABC() {
  const tok = startLearn();
  for (let k = 0; k < 5; k++) {          // five letters, then a break
    const i = (P.abc || 0) % 26, [L, word, emo] = ABC[i];
    let again = true;
    while (again) {
      showCard(`<div class="l-letter">${L}<small>${L.toLowerCase()}</small></div><div class="l-pic">${emo}</div><div class="l-word">${word}</div>`);
      await say(`${L}.`); if (!alive(tok)) return;
      await say(`${L} for ${word}.`); if (!alive(tok)) return;
      await say(`Can you say ${word}?`); if (!alive(tok)) return;
      const heard = await listenFor(7000); if (!alive(tok)) return;
      if (heard) { await playBack(heard); if (!alive(tok)) return; pose('happy', 900); await say(`${pick(PRAISE)} ${L} for ${word}!`); }
      else await say(`${word}!`);
      if (!alive(tok)) return;
      again = (await waitNext()) === 'again'; if (!alive(tok)) return;
    }
    P.abc = i + 1; save();
  }
  await say("Lovely learning! Let's rest our voice and play."); if (alive(tok)) endLearn();
}

async function runCount() {
  const tok = startLearn();
  for (let round = 0; round < 3; round++) {
    const n = 1 + ((P.count || 0) % 10), [emo, word] = pick(THINGS);
    let again = true;
    while (again) {
      showCard(`<div class="l-count">${Array.from({ length: n }, (_, i) => `<button class="cnt" data-i="${i}">${emo}</button>`).join('')}</div><div class="l-word" id="cntSay">&nbsp;</div>`);
      const items = $$('#learnCard .cnt');
      await say(`Let's count the ${n === 1 ? word.replace(/s$/, '') : word}!`); if (!alive(tok)) return;
      for (let i = 1; i <= n; i++) {
        items[i - 1].classList.add('lit'); $('#cntSay').textContent = i;
        await say(NUM[i], 0.75); if (!alive(tok)) return;
      }
      await say(`${NUM[n]}!`); if (!alive(tok)) return;
      // the child counts by touching each one
      items.forEach(b => b.classList.remove('lit'));
      await say('Now you touch and count!'); if (!alive(tok)) return;
      let c = 0;
      await new Promise(res => {
        const to = setTimeout(res, 15000);
        items.forEach(b => b.onclick = () => {
          if (b.classList.contains('lit') || !alive(tok)) return;
          b.classList.add('lit'); c++; $('#cntSay').textContent = c; say(NUM[c], 0.85);
          if (c === n) { clearTimeout(to); setTimeout(res, 900); }
        });
      });
      if (!alive(tok)) return;
      pose('happy', 900); await say(c === n ? `${pick(PRAISE)} ${NUM[n]} ${n === 1 ? word.replace(/s$/, '') : word}!` : `${NUM[n]}! Good counting.`);
      if (!alive(tok)) return;
      again = (await waitNext()) === 'again'; if (!alive(tok)) return;
    }
    P.count = (P.count || 0) + 1; save();
  }
  await say("Super counting! Let's play now."); if (alive(tok)) endLearn();
}

async function runRhyme(idx) {
  const tok = startLearn(), r = RHYMES[idx];
  let again = true;
  while (again) {
    let spoke = 0;
    showCard(`<div class="l-pic">${r.icon}</div><div class="l-line" id="rhymeLine">${r.title}</div>`);
    await say(`${r.title}. Say it with me!`); if (!alive(tok)) return;
    for (const line of r.lines) {
      $('#rhymeLine').textContent = line;
      await say(line, 0.78); if (!alive(tok)) return;
      const heard = await listenFor(4500); if (!alive(tok)) return;
      if (heard) { spoke++; pose('happy', 600); }
    }
    await say(spoke ? 'Well done! You said the rhyme with me!' : 'That was fun!'); if (!alive(tok)) return;
    again = (await waitNext()) === 'again'; if (!alive(tok)) return;
  }
  endLearn();
}

/* ---------- play-time limit: rests after N minutes until a grown-up starts it again ---------- */
let playing = false, tickLast = performance.now(), windingDown = false;
const limitMs = () => (parseFloat(S.limit) || 5) * 60000;
setInterval(() => {
  const now = performance.now();
  if (!playing || T.locked || document.hidden || !$('#start').hidden) { tickLast = now; return; }
  T.used += Math.min(5000, now - tickLast); tickLast = now; save();
  if (!windingDown && T.used > limitMs() - 30000) windDown();
  if (T.used >= limitMs()) restNow();
}, 1000);
function windDown() {
  windingDown = true;
  document.body.classList.add('dusk');   // the room slowly turns to evening
  if (ctx) { meow({ f: 380, dur: 1, end: 0.7 }); }
}
async function restNow() {
  T.locked = true; save(); playing = false;
  if (learnOn) endLearn();
  closeTray(); $('#map').hidden = true; $('#settings').hidden = true;
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }  // microphone fully off
  state = 'off'; heardHook = null;
  $('#rest').hidden = false;
  if (ctx) {
    startSleep(false); lullaby();
    await say(isBoy() ? "I'm sleepy now. Bye bye! See you later." : "Mishu is sleepy now. Bye bye! See you later.", 0.75);
    setTimeout(() => { try { ctx.suspend(); } catch (e) {} }, 2500);
  }
}
function newSession() {
  T = { used: 0, locked: false }; save(); windingDown = false;
  document.body.classList.remove('dusk');
  $('#rest').hidden = true;
  sleeping = false; clearInterval(zzzTimer); pose(null);
  $('#start').hidden = false; $('#startMsg').textContent = '';
}
$('#restGrown').addEventListener('click', () => askGrownUp(newSession));

/* ---------- grown-up check (a sum a 3-year-old can't do) ---------- */
function askGrownUp(onPass) {
  const a = 3 + Math.floor(Math.random() * 7), b = 3 + Math.floor(Math.random() * 7), ans = a + b;
  const opts = new Set([ans]); while (opts.size < 4) opts.add(ans + Math.floor(rnd(-5, 6)) || ans + 7);
  $('#gateQ').textContent = `${a} + ${b} = ?`;
  const box = $('#gateA'); box.innerHTML = '';
  [...opts].sort(() => Math.random() - 0.5).forEach(o => {
    const btn = document.createElement('button'); btn.textContent = o;
    btn.onclick = () => { $('#gate').hidden = true; if (o === ans) onPass(); };
    box.appendChild(btn);
  });
  $('#gate').hidden = false;
}
$('#gateClose').addEventListener('click', () => $('#gate').hidden = true);

/* grown-up settings: behind the grown-up check */
const gear = $('#gear');
gear.addEventListener('click', () => askGrownUp(openSettings));
function paintSettings() {
  $$('.seg[data-key]').forEach(seg => seg.querySelectorAll('button').forEach(b => b.classList.toggle('sel', String(S[seg.dataset.key]) === b.dataset.v)));
  $('#timeUsed').textContent = `Used this session: ${Math.floor(T.used / 60000)} min ${Math.floor(T.used / 1000) % 60} s of ${S.limit} min`;
}
function openSettings() { closeTray(); paintSettings(); $('#settings').hidden = false; }
$$('.seg[data-key] button').forEach(b => b.addEventListener('click', () => { S[b.parentElement.dataset.key] = b.dataset.v; save(); paintSettings(); }));
$('#restNowBtn').addEventListener('click', () => { $('#settings').hidden = true; T.used = limitMs(); restNow(); });
$('#freshTime').addEventListener('click', () => { T.used = 0; windingDown = false; document.body.classList.remove('dusk'); save(); paintSettings(); });
$('#closeSettings').addEventListener('click', () => { $('#settings').hidden = true; });

/* ---------- boot ---------- */
if (!S.limit) { S.limit = '5'; save(); }
setWho(S.who);
setWorld(P.world);
paintDress();
$('#voiceIcon').textContent = VOICE().icon;
if (T.locked) $('#rest').hidden = false;      // still resting: only a grown-up can start again
requestAnimationFrame(frame);
blinkLoop();
window.__mishu = { get P() { return P; }, get T() { return T; }, WORLDS, VOICES, stretch, setWorld, ACTS, runABC, runCount, runRhyme, restNow, askGrownUp, get state() { return state; }, set heard(fn) { heardHook = fn; } };

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
})();
