// Biblioteca de efeitos construída sobre a Web Audio API.
// Cada efeito expõe: input, output, params (schema), set(chave, valor), setEnabled(bool).

const RAMP = 0.02; // segundos de suavização para evitar estalos

function dbToGain(db) {
  return Math.pow(10, db / 20);
}

function smooth(param, value, ctx) {
  param.cancelScheduledValues(ctx.currentTime);
  param.setTargetAtTime(value, ctx.currentTime, RAMP);
}

// ---------------------------------------------------------------------------
// Classe base: cuida do bypass (true bypass digital com crossfade)
// ---------------------------------------------------------------------------
class Effect {
  constructor(ctx, type, name, color) {
    this.ctx = ctx;
    this.type = type;
    this.name = name;
    this.color = color;
    this.enabled = true;
    this.values = {};
    this.params = [];

    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this._dry = ctx.createGain(); // caminho de bypass
    this._wet = ctx.createGain(); // caminho processado
    this._dry.gain.value = 0;
    this.input.connect(this._dry).connect(this.output);
    this._wet.connect(this.output);
  }

  // Subclasses chamam isso para registrar onde o sinal processado entra/sai
  wire(first, last) {
    this.input.connect(first);
    last.connect(this._wet);
  }

  defineParams(list) {
    this.params = list;
    for (const p of list) this.values[p.key] = p.value;
  }

  applyAll() {
    for (const p of this.params) this.set(p.key, this.values[p.key]);
  }

  setEnabled(on) {
    this.enabled = on;
    smooth(this._wet.gain, on ? 1 : 0, this.ctx);
    smooth(this._dry.gain, on ? 0 : 1, this.ctx);
  }

  set(key, value) {
    this.values[key] = value;
    this.update(key, value);
  }

  update() {}

  toJSON() {
    return { type: this.type, enabled: this.enabled, values: { ...this.values } };
  }

  dispose() {
    try {
      this.input.disconnect();
      this.output.disconnect();
    } catch (_) {}
    if (this._dispose) this._dispose();
  }
}

// ---------------------------------------------------------------------------
// Noise Gate (AudioWorklet)
// ---------------------------------------------------------------------------
const GATE_WORKLET = `
class GateProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'threshold', defaultValue: -50 },
      { name: 'release', defaultValue: 120 },
    ];
  }
  constructor() { super(); this.env = 0; this.gain = 0; }
  process(inputs, outputs, params) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input.length) return true;
    const thr = Math.pow(10, params.threshold[0] / 20);
    const rel = Math.exp(-1 / (sampleRate * params.release[0] / 1000));
    const att = Math.exp(-1 / (sampleRate * 0.001));
    const n = input[0].length;
    for (let i = 0; i < n; i++) {
      let peak = 0;
      for (let c = 0; c < input.length; c++) peak = Math.max(peak, Math.abs(input[c][i]));
      this.env = peak > this.env ? peak : this.env * 0.9995 + peak * 0.0005;
      const target = this.env > thr ? 1 : 0;
      const coef = target > this.gain ? att : rel;
      this.gain = target + (this.gain - target) * coef;
      for (let c = 0; c < output.length; c++) output[c][i] = (input[c] || input[0])[i] * this.gain;
    }
    return true;
  }
}
registerProcessor('gate-processor', GateProcessor);
`;

let workletLoaded = null;
export function loadWorklets(ctx) {
  if (!workletLoaded) {
    const url = URL.createObjectURL(new Blob([GATE_WORKLET], { type: 'application/javascript' }));
    workletLoaded = ctx.audioWorklet.addModule(url);
  }
  return workletLoaded;
}

class NoiseGate extends Effect {
  constructor(ctx) {
    super(ctx, 'gate', 'Noise Gate', '#7a7f87');
    this.node = new AudioWorkletNode(ctx, 'gate-processor');
    this.wire(this.node, this.node);
    this.defineParams([
      { key: 'threshold', label: 'Threshold', min: -90, max: -10, step: 1, value: -55, unit: 'dB' },
      { key: 'release', label: 'Release', min: 10, max: 500, step: 5, value: 120, unit: 'ms' },
    ]);
  }
  update(key, v) {
    smooth(this.node.parameters.get(key), v, this.ctx);
  }
}

// ---------------------------------------------------------------------------
// Compressor
// ---------------------------------------------------------------------------
class Compressor extends Effect {
  constructor(ctx) {
    super(ctx, 'comp', 'Compressor', '#3b82f6');
    this.comp = ctx.createDynamicsCompressor();
    this.makeup = ctx.createGain();
    this.comp.knee.value = 6;
    this.comp.connect(this.makeup);
    this.wire(this.comp, this.makeup);
    this.defineParams([
      { key: 'threshold', label: 'Sustain', min: -60, max: 0, step: 1, value: -30, unit: 'dB' },
      { key: 'ratio', label: 'Ratio', min: 1, max: 20, step: 0.5, value: 4, unit: ':1' },
      { key: 'attack', label: 'Attack', min: 1, max: 100, step: 1, value: 10, unit: 'ms' },
      { key: 'release', label: 'Release', min: 20, max: 1000, step: 10, value: 200, unit: 'ms' },
      { key: 'level', label: 'Level', min: -12, max: 24, step: 0.5, value: 6, unit: 'dB' },
    ]);
  }
  update(key, v) {
    const c = this.comp;
    if (key === 'threshold') smooth(c.threshold, v, this.ctx);
    if (key === 'ratio') smooth(c.ratio, v, this.ctx);
    if (key === 'attack') smooth(c.attack, v / 1000, this.ctx);
    if (key === 'release') smooth(c.release, v / 1000, this.ctx);
    if (key === 'level') smooth(this.makeup.gain, dbToGain(v), this.ctx);
  }
}

// ---------------------------------------------------------------------------
// Drive (overdrive / distortion / fuzz)
// ---------------------------------------------------------------------------
function makeCurve(mode, amount) {
  const n = 4096;
  const curve = new Float32Array(n);
  const k = amount;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    let y;
    if (mode === 'overdrive') {
      // saturação suave e assimétrica (estilo válvula)
      const xs = x * k;
      y = Math.tanh(xs) * 0.9 + Math.tanh(xs * 0.5 + 0.1) * 0.1 - Math.tanh(0.1) * 0.1;
    } else if (mode === 'distortion') {
      // clipping mais duro
      const xs = x * k * 2;
      y = Math.max(-1, Math.min(1, xs / (1 + Math.abs(xs) * 0.3)));
      y = Math.sign(y) * Math.pow(Math.abs(y), 0.8);
    } else {
      // fuzz: quase onda quadrada, com assimetria
      const xs = x * k * 5 + 0.15;
      y = Math.sign(xs) * (1 - Math.exp(-Math.abs(xs)));
    }
    curve[i] = y;
  }
  return curve;
}

class Drive extends Effect {
  constructor(ctx) {
    super(ctx, 'drive', 'Drive', '#22c55e');
    this.pre = ctx.createGain();
    this.lowCut = ctx.createBiquadFilter(); // tira grave antes de saturar (mais definição)
    this.lowCut.type = 'highpass';
    this.lowCut.frequency.value = 120;
    this.midHump = ctx.createBiquadFilter();
    this.midHump.type = 'peaking';
    this.midHump.frequency.value = 720;
    this.midHump.Q.value = 0.8;
    this.midHump.gain.value = 6;
    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = '4x';
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.Q.value = 0.7;
    this.level = ctx.createGain();

    this.pre.connect(this.lowCut).connect(this.midHump).connect(this.shaper).connect(this.tone).connect(this.level);
    this.wire(this.pre, this.level);

    this.defineParams([
      { key: 'mode', label: 'Tipo', type: 'select', options: ['overdrive', 'distortion', 'fuzz'], value: 'overdrive' },
      { key: 'drive', label: 'Drive', min: 1, max: 50, step: 0.5, value: 8 },
      { key: 'tone', label: 'Tone', min: 500, max: 12000, step: 50, value: 4000, unit: 'Hz' },
      { key: 'level', label: 'Level', min: -30, max: 6, step: 0.5, value: -10, unit: 'dB' },
    ]);
  }
  update(key, v) {
    if (key === 'mode' || key === 'drive') {
      this.shaper.curve = makeCurve(this.values.mode, this.values.drive);
    }
    if (key === 'tone') smooth(this.tone.frequency, v, this.ctx);
    if (key === 'level') smooth(this.level.gain, dbToGain(v), this.ctx);
  }
}

// ---------------------------------------------------------------------------
// Equalizador estilo amplificador
// ---------------------------------------------------------------------------
class AmpEQ extends Effect {
  constructor(ctx) {
    super(ctx, 'eq', 'Amp EQ', '#f59e0b');
    const mk = (type, f, q) => {
      const b = ctx.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      if (q) b.Q.value = q;
      return b;
    };
    this.bass = mk('lowshelf', 120);
    this.mid = mk('peaking', 800, 0.7);
    this.treble = mk('highshelf', 3200);
    this.presence = mk('peaking', 5000, 1.2);
    this.gain = ctx.createGain();
    this.bass.connect(this.mid).connect(this.treble).connect(this.presence).connect(this.gain);
    this.wire(this.bass, this.gain);
    this.defineParams([
      { key: 'bass', label: 'Bass', min: -15, max: 15, step: 0.5, value: 0, unit: 'dB' },
      { key: 'mid', label: 'Middle', min: -15, max: 15, step: 0.5, value: 0, unit: 'dB' },
      { key: 'treble', label: 'Treble', min: -15, max: 15, step: 0.5, value: 0, unit: 'dB' },
      { key: 'presence', label: 'Presence', min: -15, max: 15, step: 0.5, value: 0, unit: 'dB' },
      { key: 'volume', label: 'Volume', min: -20, max: 12, step: 0.5, value: 0, unit: 'dB' },
    ]);
  }
  update(key, v) {
    if (key === 'volume') return smooth(this.gain.gain, dbToGain(v), this.ctx);
    smooth(this[key].gain, v, this.ctx);
  }
}

// ---------------------------------------------------------------------------
// Simulador de gabinete (filtragem que imita um falante de guitarra)
// ---------------------------------------------------------------------------
class Cabinet extends Effect {
  constructor(ctx) {
    super(ctx, 'cab', 'Cabinet', '#a16207');
    const f = (type, freq, q, gain) => {
      const b = ctx.createBiquadFilter();
      b.type = type;
      b.frequency.value = freq;
      b.Q.value = q;
      if (gain !== undefined) b.gain.value = gain;
      return b;
    };
    this.hp = f('highpass', 80, 0.7);
    this.reso = f('peaking', 110, 1.5, 3);
    this.notch = f('peaking', 400, 1.2, -3);
    this.peak = f('peaking', 2500, 1.0, 3);
    this.lp1 = f('lowpass', 5000, 0.7);
    this.lp2 = f('lowpass', 5000, 0.7);
    this.hp.connect(this.reso).connect(this.notch).connect(this.peak).connect(this.lp1).connect(this.lp2);
    this.wire(this.hp, this.lp2);
    this.defineParams([
      { key: 'size', label: 'Tamanho', type: 'select', options: ['1x12', '2x12', '4x12'], value: '2x12' },
      { key: 'brightness', label: 'Brilho', min: 2500, max: 8000, step: 100, value: 5000, unit: 'Hz' },
    ]);
  }
  update(key, v) {
    if (key === 'size') {
      const cfg = { '1x12': [100, 130, 2], '2x12': [80, 110, 3], '4x12': [70, 95, 5] }[v];
      smooth(this.hp.frequency, cfg[0], this.ctx);
      smooth(this.reso.frequency, cfg[1], this.ctx);
      smooth(this.reso.gain, cfg[2], this.ctx);
    }
    if (key === 'brightness') {
      smooth(this.lp1.frequency, v, this.ctx);
      smooth(this.lp2.frequency, v, this.ctx);
    }
  }
}

// ---------------------------------------------------------------------------
// Efeitos de modulação baseados em linha de atraso com LFO
// ---------------------------------------------------------------------------
class ModDelay extends Effect {
  constructor(ctx, type, name, color, baseDelay) {
    super(ctx, type, name, color);
    this.splitIn = ctx.createGain();
    this.dryMix = ctx.createGain();
    this.wetMix = ctx.createGain();
    this.sum = ctx.createGain();
    this.delay = ctx.createDelay(0.1);
    this.delay.delayTime.value = baseDelay;
    this.fb = ctx.createGain();
    this.fb.gain.value = 0;
    this.lfo = ctx.createOscillator();
    this.lfoDepth = ctx.createGain();
    this.lfo.connect(this.lfoDepth).connect(this.delay.delayTime);
    this.lfo.start();

    this.splitIn.connect(this.dryMix).connect(this.sum);
    this.splitIn.connect(this.delay).connect(this.wetMix).connect(this.sum);
    this.delay.connect(this.fb).connect(this.delay);
    this.wire(this.splitIn, this.sum);
  }
  _dispose() {
    try { this.lfo.stop(); } catch (_) {}
  }
  setMix(v) {
    smooth(this.wetMix.gain, v, this.ctx);
    smooth(this.dryMix.gain, 1 - v * 0.5, this.ctx);
  }
}

class Chorus extends ModDelay {
  constructor(ctx) {
    super(ctx, 'chorus', 'Chorus', '#06b6d4', 0.018);
    this.defineParams([
      { key: 'rate', label: 'Rate', min: 0.05, max: 5, step: 0.05, value: 0.8, unit: 'Hz' },
      { key: 'depth', label: 'Depth', min: 0, max: 100, step: 1, value: 40, unit: '%' },
      { key: 'mix', label: 'Mix', min: 0, max: 100, step: 1, value: 50, unit: '%' },
    ]);
  }
  update(key, v) {
    if (key === 'rate') smooth(this.lfo.frequency, v, this.ctx);
    if (key === 'depth') smooth(this.lfoDepth.gain, (v / 100) * 0.006, this.ctx);
    if (key === 'mix') this.setMix(v / 100);
  }
}

class Flanger extends ModDelay {
  constructor(ctx) {
    super(ctx, 'flanger', 'Flanger', '#8b5cf6', 0.004);
    this.defineParams([
      { key: 'rate', label: 'Rate', min: 0.05, max: 3, step: 0.05, value: 0.25, unit: 'Hz' },
      { key: 'depth', label: 'Depth', min: 0, max: 100, step: 1, value: 60, unit: '%' },
      { key: 'feedback', label: 'Feedback', min: 0, max: 90, step: 1, value: 50, unit: '%' },
      { key: 'mix', label: 'Mix', min: 0, max: 100, step: 1, value: 50, unit: '%' },
    ]);
  }
  update(key, v) {
    if (key === 'rate') smooth(this.lfo.frequency, v, this.ctx);
    if (key === 'depth') smooth(this.lfoDepth.gain, (v / 100) * 0.0035, this.ctx);
    if (key === 'feedback') smooth(this.fb.gain, v / 100, this.ctx);
    if (key === 'mix') this.setMix(v / 100);
  }
}

// ---------------------------------------------------------------------------
// Phaser (filtros all-pass modulados)
// ---------------------------------------------------------------------------
class Phaser extends Effect {
  constructor(ctx) {
    super(ctx, 'phaser', 'Phaser', '#d946ef');
    this.inNode = ctx.createGain();
    this.sum = ctx.createGain();
    this.wetMix = ctx.createGain();
    this.lfo = ctx.createOscillator();
    this.lfoDepth = ctx.createGain();
    this.lfo.connect(this.lfoDepth);
    this.lfo.start();
    this.stages = [];
    let prev = this.inNode;
    for (let i = 0; i < 4; i++) {
      const ap = ctx.createBiquadFilter();
      ap.type = 'allpass';
      ap.frequency.value = 700;
      ap.Q.value = 0.5;
      this.lfoDepth.connect(ap.frequency);
      prev.connect(ap);
      prev = ap;
      this.stages.push(ap);
    }
    this.fb = ctx.createGain();
    // Web Audio exige um DelayNode dentro de qualquer laço de realimentação
    this.fbDelay = ctx.createDelay(0.01);
    prev.connect(this.fb).connect(this.fbDelay).connect(this.stages[0]);
    prev.connect(this.wetMix).connect(this.sum);
    this.inNode.connect(this.sum);
    this.wire(this.inNode, this.sum);
    this.defineParams([
      { key: 'rate', label: 'Rate', min: 0.05, max: 5, step: 0.05, value: 0.5, unit: 'Hz' },
      { key: 'depth', label: 'Depth', min: 0, max: 100, step: 1, value: 70, unit: '%' },
      { key: 'feedback', label: 'Feedback', min: 0, max: 80, step: 1, value: 30, unit: '%' },
    ]);
    this.wetMix.gain.value = 1;
  }
  _dispose() {
    try { this.lfo.stop(); } catch (_) {}
  }
  update(key, v) {
    if (key === 'rate') smooth(this.lfo.frequency, v, this.ctx);
    if (key === 'depth') smooth(this.lfoDepth.gain, (v / 100) * 650, this.ctx);
    if (key === 'feedback') smooth(this.fb.gain, v / 100, this.ctx);
  }
}

// ---------------------------------------------------------------------------
// Tremolo
// ---------------------------------------------------------------------------
class Tremolo extends Effect {
  constructor(ctx) {
    super(ctx, 'tremolo', 'Tremolo', '#ec4899');
    this.vca = ctx.createGain();
    this.lfo = ctx.createOscillator();
    this.lfoDepth = ctx.createGain();
    this.lfo.connect(this.lfoDepth).connect(this.vca.gain);
    this.lfo.start();
    this.wire(this.vca, this.vca);
    this.defineParams([
      { key: 'wave', label: 'Onda', type: 'select', options: ['sine', 'triangle', 'square'], value: 'sine' },
      { key: 'rate', label: 'Rate', min: 0.5, max: 15, step: 0.1, value: 5, unit: 'Hz' },
      { key: 'depth', label: 'Depth', min: 0, max: 100, step: 1, value: 50, unit: '%' },
    ]);
  }
  _dispose() {
    try { this.lfo.stop(); } catch (_) {}
  }
  update(key, v) {
    if (key === 'wave') this.lfo.type = v;
    if (key === 'rate') smooth(this.lfo.frequency, v, this.ctx);
    if (key === 'depth') {
      const d = v / 100 / 2;
      smooth(this.vca.gain, 1 - d, this.ctx);
      smooth(this.lfoDepth.gain, d, this.ctx);
    }
  }
}

// ---------------------------------------------------------------------------
// Delay
// ---------------------------------------------------------------------------
class Delay extends Effect {
  constructor(ctx) {
    super(ctx, 'delay', 'Delay', '#eab308');
    this.inNode = ctx.createGain();
    this.sum = ctx.createGain();
    this.delay = ctx.createDelay(2.0);
    this.fb = ctx.createGain();
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.wetMix = ctx.createGain();
    this.inNode.connect(this.sum);
    this.inNode.connect(this.delay);
    this.delay.connect(this.tone).connect(this.fb).connect(this.delay);
    this.tone.connect(this.wetMix).connect(this.sum);
    this.wire(this.inNode, this.sum);
    this.defineParams([
      { key: 'time', label: 'Time', min: 20, max: 2000, step: 5, value: 380, unit: 'ms' },
      { key: 'feedback', label: 'Feedback', min: 0, max: 95, step: 1, value: 35, unit: '%' },
      { key: 'tone', label: 'Tone', min: 800, max: 12000, step: 100, value: 4500, unit: 'Hz' },
      { key: 'mix', label: 'Mix', min: 0, max: 100, step: 1, value: 30, unit: '%' },
    ]);
  }
  update(key, v) {
    if (key === 'time') smooth(this.delay.delayTime, v / 1000, this.ctx);
    if (key === 'feedback') smooth(this.fb.gain, v / 100, this.ctx);
    if (key === 'tone') smooth(this.tone.frequency, v, this.ctx);
    if (key === 'mix') smooth(this.wetMix.gain, v / 100, this.ctx);
  }
}

// ---------------------------------------------------------------------------
// Reverb (convolução com resposta ao impulso gerada)
// ---------------------------------------------------------------------------
function makeImpulse(ctx, seconds, damping) {
  const rate = ctx.sampleRate;
  const len = Math.max(1, Math.floor(rate * seconds));
  const buf = ctx.createBuffer(2, len, rate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const noise = Math.random() * 2 - 1;
      lp = lp + (noise - lp) * (1 - damping * t); // agudos morrem antes
      d[i] = lp * Math.pow(1 - t, 3);
    }
  }
  return buf;
}

class Reverb extends Effect {
  constructor(ctx) {
    super(ctx, 'reverb', 'Reverb', '#14b8a6');
    this.inNode = ctx.createGain();
    this.sum = ctx.createGain();
    this.preDelay = ctx.createDelay(0.2);
    this.conv = ctx.createConvolver();
    this.wetMix = ctx.createGain();
    this.inNode.connect(this.sum);
    this.inNode.connect(this.preDelay).connect(this.conv).connect(this.wetMix).connect(this.sum);
    this.wire(this.inNode, this.sum);
    this._timer = null;
    this.defineParams([
      { key: 'decay', label: 'Decay', min: 0.3, max: 8, step: 0.1, value: 2.2, unit: 's' },
      { key: 'damping', label: 'Damping', min: 0, max: 95, step: 1, value: 50, unit: '%' },
      { key: 'predelay', label: 'Pre-delay', min: 0, max: 150, step: 1, value: 20, unit: 'ms' },
      { key: 'mix', label: 'Mix', min: 0, max: 100, step: 1, value: 25, unit: '%' },
    ]);
  }
  update(key, v) {
    if (key === 'decay' || key === 'damping') {
      clearTimeout(this._timer);
      this._timer = setTimeout(() => {
        this.conv.buffer = makeImpulse(this.ctx, this.values.decay, this.values.damping / 100);
      }, 60);
    }
    if (key === 'predelay') smooth(this.preDelay.delayTime, v / 1000, this.ctx);
    if (key === 'mix') smooth(this.wetMix.gain, (v / 100) * 1.5, this.ctx);
  }
}

// ---------------------------------------------------------------------------
// Registro de efeitos disponíveis
// ---------------------------------------------------------------------------
export const EFFECT_TYPES = {
  gate: NoiseGate,
  comp: Compressor,
  drive: Drive,
  eq: AmpEQ,
  cab: Cabinet,
  chorus: Chorus,
  flanger: Flanger,
  phaser: Phaser,
  tremolo: Tremolo,
  delay: Delay,
  reverb: Reverb,
};

export const EFFECT_LABELS = {
  gate: 'Noise Gate',
  comp: 'Compressor',
  drive: 'Drive / Distorção / Fuzz',
  eq: 'Amp EQ',
  cab: 'Cabinet (simulador de caixa)',
  chorus: 'Chorus',
  flanger: 'Flanger',
  phaser: 'Phaser',
  tremolo: 'Tremolo',
  delay: 'Delay',
  reverb: 'Reverb',
};

export function createEffect(ctx, type, state) {
  const Cls = EFFECT_TYPES[type];
  if (!Cls) throw new Error('Efeito desconhecido: ' + type);
  const fx = new Cls(ctx);
  if (state && state.values) Object.assign(fx.values, state.values);
  fx.applyAll();
  fx.setEnabled(state ? state.enabled !== false : true);
  return fx;
}
