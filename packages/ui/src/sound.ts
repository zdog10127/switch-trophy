/**
 * Original sound effects, synthesized with Web Audio at play time. No audio files, no samples,
 * and no copies of any platform's notification sounds: the cues only follow the *feel* of console
 * achievement pops (a short swell into a punchy pop and a bright, glassy chime with a sparkling tail).
 *
 * Every cue is built from the same layers, so they sound like one family:
 *  - swell:   filtered noise rising into the impact (the "here it comes" moment),
 *  - pop:     a soft low "bloop" with a tiny click (the selo hitting the page),
 *  - chime:   FM bells (glassy, a little metallic), spread across the stereo field,
 *  - shimmer: very high pings bouncing left/right through a delay,
 *  - room:    a generated reverb that glues it all together.
 * Higher rarities get more of each layer.
 */
import type { Rarity } from '@trofeus/shared';

export type SoundCue = Rarity | 'coroa' | 'desfazer' | 'candidato';

interface Options {
  enabled: boolean;
  volume: number; // 0..1
}

const STORAGE_KEY = 'trofeus.sound';
const clamp = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.7);
let options: Options = loadOptions();
let live: { ctx: AudioContext; bus: Bus } | null = null;

function loadOptions(): Options {
  const fromUrl = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
  let saved: Partial<Options> = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Options>;
  } catch {
    /* private mode or no storage */
  }
  const urlOff = fromUrl?.get('som') === '0';
  const urlVol = fromUrl?.get('volume');
  return {
    enabled: urlOff ? false : (saved.enabled ?? true),
    volume: clamp(urlVol !== null && urlVol !== undefined ? Number(urlVol) : (saved.volume ?? 0.7)),
  };
}

export function soundOptions(): Options {
  return { ...options };
}

export function setSoundOptions(next: Partial<Options>): Options {
  options = { ...options, ...next, volume: clamp(next.volume ?? options.volume) };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(options));
  } catch {
    /* ignore */
  }
  if (live) live.bus.master.gain.setTargetAtTime(options.volume, live.ctx.currentTime, 0.02);
  return { ...options };
}

// ---------- signal chain ----------

interface Bus {
  master: GainNode;
  /** dry signal */
  dry: AudioNode;
  /** reverb send */
  wet: AudioNode;
}

/** Stereo reverb impulse: decaying noise with a short pre-delay, generated once per context. */
function roomImpulse(a: BaseAudioContext, seconds = 2.2): AudioBuffer {
  const rate = a.sampleRate;
  const len = Math.ceil(rate * seconds);
  const buf = a.createBuffer(2, len, rate);
  let seed = 1234567;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    const pre = Math.floor(rate * 0.012);
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / rate;
      d[i] = (rnd() * 2 - 1) * Math.exp(-t * 3.2) * (1 - Math.exp(-t * 60));
    }
  }
  return buf;
}

function makeBus(a: BaseAudioContext, volume: number): Bus {
  const master = a.createGain();
  master.gain.value = volume;
  // Gentle glue + safety: soft compression, then a limiter-ish stage.
  const comp = a.createDynamicsCompressor();
  comp.threshold.value = -18;
  comp.knee.value = 12;
  comp.ratio.value = 4;
  comp.attack.value = 0.004;
  comp.release.value = 0.18;
  const limiter = a.createDynamicsCompressor();
  limiter.threshold.value = -3;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.08;
  // A touch of air on top.
  const air = a.createBiquadFilter();
  air.type = 'highshelf';
  air.frequency.value = 7000;
  air.gain.value = 2.5;

  const sum = a.createGain();
  sum.connect(air).connect(comp).connect(limiter).connect(master).connect(a.destination);

  const dry = a.createGain();
  dry.connect(sum);
  const verb = a.createConvolver();
  verb.buffer = roomImpulse(a);
  const wet = a.createGain();
  wet.gain.value = 0.32;
  wet.connect(verb).connect(sum);
  return { master, dry, wet };
}

function audio(): { ctx: AudioContext; bus: Bus } | null {
  if (typeof window === 'undefined') return null;
  const AC =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  if (!live) {
    const ctx = new AC();
    live = { ctx, bus: makeBus(ctx, options.volume) };
  }
  if (live.ctx.state === 'suspended') void live.ctx.resume();
  return live;
}

/**
 * Browsers only allow audio after a user gesture. Call once at startup: the first click or key
 * press anywhere unlocks it. (OBS browser sources do not need this.)
 */
export function primeAudioOnGesture(): void {
  if (typeof window === 'undefined') return;
  const go = () => {
    audio();
    window.removeEventListener('pointerdown', go);
    window.removeEventListener('keydown', go);
  };
  window.addEventListener('pointerdown', go);
  window.addEventListener('keydown', go);
}

// ---------- layers ----------

const NOTE = (semitonesFromA4: number) => 440 * Math.pow(2, semitonesFromA4 / 12);
const N = {
  C4: NOTE(-9), E4: NOTE(-5), G4: NOTE(-2),
  C5: NOTE(3), D5: NOTE(5), E5: NOTE(7), G5: NOTE(10), A5: NOTE(12), B5: NOTE(14),
  C6: NOTE(15), D6: NOTE(17), E6: NOTE(19), G6: NOTE(22), A6: NOTE(24), B6: NOTE(26),
  C7: NOTE(27), E7: NOTE(31), G7: NOTE(34),
}; // prettier-ignore

interface Out {
  a: BaseAudioContext;
  bus: Bus;
}

function panned(o: Out, pan: number, wet = 1): AudioNode {
  const p = o.a.createStereoPanner();
  p.pan.value = Math.max(-1, Math.min(1, pan));
  p.connect(o.bus.dry);
  if (wet > 0) {
    const s = o.a.createGain();
    s.gain.value = wet;
    p.connect(s).connect(o.bus.wet);
  }
  return p;
}

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(a: BaseAudioContext): AudioBufferSourceNode {
  let buf = noiseCache.get(a);
  if (!buf) {
    buf = a.createBuffer(1, a.sampleRate * 2, a.sampleRate);
    const d = buf.getChannelData(0);
    let seed = 42;
    for (let i = 0; i < d.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      d[i] = (seed / 0x7fffffff) * 2 - 1;
    }
    noiseCache.set(a, buf);
  }
  const s = a.createBufferSource();
  s.buffer = buf;
  return s;
}

/** Filtered noise that rises into `peak`, then cuts off fast: the anticipation before the pop. */
function swell(o: Out, start: number, peak: number, gain: number, top = 5200) {
  const { a } = o;
  const n = noise(a);
  const bp = a.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 0.9;
  bp.frequency.setValueAtTime(380, start);
  bp.frequency.exponentialRampToValueAtTime(top, peak);
  const v = a.createGain();
  v.gain.setValueAtTime(0.0001, start);
  v.gain.exponentialRampToValueAtTime(gain, peak - 0.01);
  v.gain.exponentialRampToValueAtTime(0.0001, peak + 0.07);
  n.connect(bp)
    .connect(v)
    .connect(panned(o, 0, 0.6));
  n.start(start);
  n.stop(peak + 0.1);
}

/** Soft low "bloop" with a short bright click on top. */
function pop(o: Out, t: number, gain: number, low = 92) {
  const { a } = o;
  const body = a.createOscillator();
  body.type = 'sine';
  body.frequency.setValueAtTime(low * 2.6, t);
  body.frequency.exponentialRampToValueAtTime(low, t + 0.09);
  const bv = a.createGain();
  bv.gain.setValueAtTime(0.0001, t);
  bv.gain.exponentialRampToValueAtTime(gain, t + 0.006);
  bv.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
  body.connect(bv).connect(panned(o, 0, 0.15));
  body.start(t);
  body.stop(t + 0.25);

  const click = a.createOscillator();
  click.type = 'triangle';
  click.frequency.value = 2600;
  const cv = a.createGain();
  cv.gain.setValueAtTime(gain * 0.22, t);
  cv.gain.exponentialRampToValueAtTime(0.0001, t + 0.012);
  click.connect(cv).connect(panned(o, 0, 0.3));
  click.start(t);
  click.stop(t + 0.02);
}

/** Deep sine under the impact for weight (legendary and crown). */
function sub(o: Out, t: number, gain: number, f = 55) {
  const { a } = o;
  const s = a.createOscillator();
  s.type = 'sine';
  s.frequency.setValueAtTime(f * 1.5, t);
  s.frequency.exponentialRampToValueAtTime(f, t + 0.12);
  const v = a.createGain();
  v.gain.setValueAtTime(0.0001, t);
  v.gain.exponentialRampToValueAtTime(gain, t + 0.01);
  v.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
  s.connect(v).connect(panned(o, 0, 0));
  s.start(t);
  s.stop(t + 0.55);
}

/** FM bell: glassy attack that mellows as the modulation fades. */
function bell(o: Out, f: number, t: number, dur: number, gain: number, pan = 0, ratio = 3.5, bright = 1) {
  const { a } = o;
  const car = a.createOscillator();
  car.type = 'sine';
  car.frequency.value = f;
  const mod = a.createOscillator();
  mod.type = 'sine';
  mod.frequency.value = f * ratio;
  const idx = a.createGain();
  idx.gain.setValueAtTime(f * 2.2 * bright, t);
  idx.gain.exponentialRampToValueAtTime(f * 0.05, t + dur * 0.6);
  mod.connect(idx).connect(car.frequency);
  const v = a.createGain();
  v.gain.setValueAtTime(0.0001, t);
  v.gain.exponentialRampToValueAtTime(gain, t + 0.004);
  v.gain.exponentialRampToValueAtTime(gain * 0.35, t + 0.08);
  v.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  car.connect(v).connect(panned(o, pan, 1));
  // a quiet octave partial adds sparkle to the attack
  const hi = a.createOscillator();
  hi.type = 'sine';
  hi.frequency.value = f * 2.01;
  const hv = a.createGain();
  hv.gain.setValueAtTime(0.0001, t);
  hv.gain.exponentialRampToValueAtTime(gain * 0.25, t + 0.003);
  hv.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.35);
  hi.connect(hv).connect(panned(o, -pan, 1));
  for (const osc of [car, mod, hi]) {
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }
}

/** Tiny high pings bouncing left and right through a delay. */
function shimmer(o: Out, t: number, notes: number[], step: number, gain: number) {
  const { a } = o;
  const delayL = a.createDelay(1);
  const delayR = a.createDelay(1);
  delayL.delayTime.value = 0.13;
  delayR.delayTime.value = 0.19;
  const fb = a.createGain();
  fb.gain.value = 0.38;
  const panL = a.createStereoPanner();
  const panR = a.createStereoPanner();
  panL.pan.value = -0.7;
  panR.pan.value = 0.7;
  const input = a.createGain();
  input.connect(delayL);
  delayL.connect(panL).connect(o.bus.wet);
  delayL.connect(delayR);
  delayR.connect(panR).connect(o.bus.wet);
  delayR.connect(fb).connect(delayL);
  panL.connect(o.bus.dry);
  panR.connect(o.bus.dry);
  notes.forEach((f, i) => {
    const at = t + i * step;
    const osc = a.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = f;
    const v = a.createGain();
    v.gain.setValueAtTime(0.0001, at);
    v.gain.exponentialRampToValueAtTime(gain, at + 0.003);
    v.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
    osc.connect(v);
    v.connect(input);
    v.connect(panned(o, i % 2 ? 0.35 : -0.35, 0.5));
    osc.start(at);
    osc.stop(at + 0.2);
  });
}

/** Warm detuned chord under the chime. */
function pad(o: Out, freqs: number[], t: number, dur: number, gain: number) {
  const { a } = o;
  const lp = a.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(500, t);
  lp.frequency.linearRampToValueAtTime(2600, t + dur * 0.35);
  lp.frequency.linearRampToValueAtTime(900, t + dur);
  const v = a.createGain();
  v.gain.setValueAtTime(0.0001, t);
  v.gain.exponentialRampToValueAtTime(gain, t + 0.15);
  v.gain.setValueAtTime(gain, t + dur * 0.5);
  v.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  lp.connect(v).connect(panned(o, 0, 1));
  freqs.forEach((f, i) => {
    for (const det of [-9, 9]) {
      const osc = a.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = f;
      osc.detune.value = det + i * 2;
      osc.connect(lp);
      osc.start(t);
      osc.stop(t + dur + 0.05);
    }
  });
}

/** Soft brass-like note for the crown fanfare. */
function horn(o: Out, f: number, t: number, dur: number, gain: number, pan = 0) {
  const { a } = o;
  const osc = a.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.value = f;
  const osc2 = a.createOscillator();
  osc2.type = 'square';
  osc2.frequency.value = f / 2;
  const lp = a.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 1.4;
  lp.frequency.setValueAtTime(350, t);
  lp.frequency.linearRampToValueAtTime(2400, t + 0.07);
  lp.frequency.exponentialRampToValueAtTime(1100, t + dur);
  const v = a.createGain();
  v.gain.setValueAtTime(0.0001, t);
  v.gain.exponentialRampToValueAtTime(gain, t + 0.05);
  v.gain.setValueAtTime(gain * 0.85, t + dur * 0.7);
  v.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  const g2 = a.createGain();
  g2.gain.value = 0.25;
  osc.connect(lp);
  osc2.connect(g2).connect(lp);
  lp.connect(v).connect(panned(o, pan, 0.9));
  for (const x of [osc, osc2]) {
    x.start(t);
    x.stop(t + dur + 0.05);
  }
}

function timpani(o: Out, t: number, dur: number) {
  const { a } = o;
  const n = noise(a);
  const bp = a.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 130;
  bp.Q.value = 1.1;
  const v = a.createGain();
  v.gain.setValueAtTime(0.0001, t);
  v.gain.exponentialRampToValueAtTime(0.7, t + dur * 0.92);
  v.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.05);
  n.connect(bp)
    .connect(v)
    .connect(panned(o, 0, 0.4));
  n.start(t);
  n.stop(t + dur + 0.1);
}

// ---------- cues ----------

/** How long before the impact each cue starts (its swell). */
const PREROLL: Record<SoundCue, number> = {
  comum: 0.18,
  rara: 0.28,
  lendaria: 0.45,
  coroa: 0,
  candidato: 0,
  desfazer: 0,
};

/** Approximate total length of each cue after the impact (for previews and tests). */
export const CUE_LENGTH: Record<SoundCue, number> = {
  comum: 1.4,
  rara: 1.9,
  lendaria: 3.0,
  coroa: 5.0,
  candidato: 1.0,
  desfazer: 0.6,
};

/** Schedules `cue` with its impact at `t` (seconds, context time). */
function schedule(o: Out, cue: SoundCue, t: number) {
  switch (cue) {
    case 'comum':
      swell(o, t - 0.18, t, 0.06, 3800);
      pop(o, t, 0.5);
      bell(o, N.E6, t + 0.005, 0.9, 0.2, -0.15);
      bell(o, N.B6, t + 0.085, 1.1, 0.16, 0.2);
      shimmer(o, t + 0.16, [N.E7, N.G7, N.B6 * 2], 0.05, 0.035);
      break;
    case 'rara':
      swell(o, t - 0.28, t, 0.08, 4600);
      pop(o, t, 0.55);
      [N.G5, N.C6, N.E6].forEach((f, i) => bell(o, f, t + 0.005 + i * 0.055, 1.3, 0.17, (i - 1) * 0.35));
      bell(o, N.G6, t + 0.22, 1.5, 0.15, 0.1, 3.5, 1.3);
      shimmer(o, t + 0.25, [N.C7, N.E7, N.G7, N.E7, N.C7 * 2], 0.045, 0.035);
      break;
    case 'lendaria':
      swell(o, t - 0.45, t, 0.11, 6200);
      sub(o, t, 0.5);
      pop(o, t, 0.6, 84);
      [N.C5, N.E5, N.G5, N.C6].forEach((f, i) =>
        bell(o, f, t + 0.004 + i * 0.03, 1.8, 0.15, (i - 1.5) * 0.3),
      );
      bell(o, N.E6, t + 0.16, 1.8, 0.15, -0.25, 3.5, 1.2);
      bell(o, N.G6, t + 0.32, 2.0, 0.14, 0.25, 3.5, 1.3);
      bell(o, N.C7, t + 0.5, 2.2, 0.11, 0, 2.0, 0.8);
      pad(o, [N.C4, N.G4, N.E5], t + 0.02, 2.6, 0.035);
      shimmer(o, t + 0.3, [N.C7, N.E7, N.G7, N.C7 * 2, N.G7, N.E7 * 2, N.G7 * 2, N.C7 * 4], 0.07, 0.03);
      break;
    case 'coroa': {
      // Original short fanfare: drum roll → rising call → held major chord with bells and shimmer.
      // The chord lands 1.68 s after the start, in sync with the crown drop in the celebration.
      timpani(o, t, 0.9);
      const call = t + 0.9;
      horn(o, N.G4, call, 0.18, 0.11, -0.2);
      horn(o, N.C5, call + 0.2, 0.18, 0.11, 0.2);
      horn(o, N.E5, call + 0.4, 0.18, 0.11, -0.1);
      horn(o, N.D5, call + 0.6, 0.15, 0.1, 0.1);
      const hit = call + 0.78;
      sub(o, hit, 0.55, 49);
      pop(o, hit, 0.5, 80);
      [N.C5, N.E5, N.G5].forEach((f, i) => horn(o, f, hit, 2.0, 0.075, (i - 1) * 0.4));
      pad(o, [N.C4, N.E4, N.G4], hit, 3.2, 0.04);
      [N.C6, N.E6, N.G6, N.C7].forEach((f, i) =>
        bell(o, f, hit + 0.05 + i * 0.09, 2.2, 0.12, (i - 1.5) * 0.35),
      );
      shimmer(
        o,
        hit + 0.4,
        [N.C7, N.E7, N.G7, N.C7 * 2, N.E7 * 2, N.G7 * 2, N.C7 * 4, N.G7 * 2, N.E7 * 2],
        0.08,
        0.028,
      );
      break;
    }
    case 'candidato':
      bell(o, N.A5, t, 0.7, 0.14, -0.2, 2.0, 0.6);
      bell(o, N.D6, t + 0.12, 0.9, 0.14, 0.2, 2.0, 0.6);
      break;
    case 'desfazer': {
      const { a } = o;
      const osc = a.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(620, t);
      osc.frequency.exponentialRampToValueAtTime(260, t + 0.2);
      const v = a.createGain();
      v.gain.setValueAtTime(0.0001, t);
      v.gain.exponentialRampToValueAtTime(0.42, t + 0.01);
      v.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
      osc.connect(v).connect(panned(o, 0, 0.3));
      osc.start(t);
      osc.stop(t + 0.3);
      break;
    }
  }
}

/**
 * Plays a cue with its impact `delay` seconds from now (the swell starts a little before).
 * Silently does nothing when sound is off or unavailable.
 */
export function playCue(cue: SoundCue, delay = 0): void {
  if (!options.enabled || options.volume <= 0) return;
  const au = audio();
  if (!au) return;
  const now = au.ctx.currentTime;
  const impact = Math.max(now + delay, now + PREROLL[cue] + 0.02);
  schedule({ a: au.ctx, bus: au.bus }, cue, impact);
}

/**
 * Renders a cue offline (no speakers involved) and returns the audio, e.g. to measure it in tests
 * or to make a preview file. The impact is placed right after the pre-roll.
 */
export async function renderCue(cue: SoundCue, sampleRate = 44100): Promise<AudioBuffer> {
  const OAC = (globalThis as unknown as { OfflineAudioContext?: typeof OfflineAudioContext })
    .OfflineAudioContext;
  if (!OAC) throw new Error('OfflineAudioContext indisponível');
  const length = PREROLL[cue] + CUE_LENGTH[cue] + 2.4; // + reverb tail
  const a = new OAC(2, Math.ceil(length * sampleRate), sampleRate);
  schedule({ a, bus: makeBus(a, 1) }, cue, PREROLL[cue] + 0.02);
  return a.startRendering();
}
