// Presets de fábrica. Cada preset é uma lista ordenada de pedais.
export const FACTORY_PRESETS = {
  'Limpo com brilho': [
    { type: 'gate', enabled: true, values: { threshold: -60, release: 150 } },
    { type: 'comp', enabled: true, values: { threshold: -28, ratio: 3, attack: 15, release: 250, level: 5 } },
    { type: 'eq', enabled: true, values: { bass: 1, mid: -1, treble: 3, presence: 2, volume: 0 } },
    { type: 'cab', enabled: true, values: { size: '2x12', brightness: 6500 } },
    { type: 'chorus', enabled: false, values: { rate: 0.7, depth: 35, mix: 45 } },
    { type: 'reverb', enabled: true, values: { decay: 1.8, damping: 45, predelay: 15, mix: 20 } },
  ],
  Crunch: [
    { type: 'gate', enabled: true, values: { threshold: -55, release: 120 } },
    { type: 'drive', enabled: true, values: { mode: 'overdrive', drive: 10, tone: 4200, level: -9 } },
    { type: 'eq', enabled: true, values: { bass: 2, mid: 3, treble: 1, presence: 1, volume: 0 } },
    { type: 'cab', enabled: true, values: { size: '2x12', brightness: 5000 } },
    { type: 'reverb', enabled: true, values: { decay: 1.4, damping: 55, predelay: 10, mix: 15 } },
  ],
  'Lead com delay': [
    { type: 'gate', enabled: true, values: { threshold: -50, release: 100 } },
    { type: 'comp', enabled: true, values: { threshold: -35, ratio: 4, attack: 8, release: 200, level: 6 } },
    { type: 'drive', enabled: true, values: { mode: 'distortion', drive: 22, tone: 3800, level: -14 } },
    { type: 'eq', enabled: true, values: { bass: 1, mid: 5, treble: 0, presence: 2, volume: 0 } },
    { type: 'cab', enabled: true, values: { size: '4x12', brightness: 4800 } },
    { type: 'delay', enabled: true, values: { time: 420, feedback: 35, tone: 4000, mix: 28 } },
    { type: 'reverb', enabled: true, values: { decay: 2.4, damping: 50, predelay: 25, mix: 22 } },
  ],
  'Fuzz anos 60': [
    { type: 'drive', enabled: true, values: { mode: 'fuzz', drive: 12, tone: 3000, level: -16 } },
    { type: 'eq', enabled: true, values: { bass: 3, mid: -3, treble: 2, presence: 0, volume: 0 } },
    { type: 'cab', enabled: true, values: { size: '1x12', brightness: 4500 } },
    { type: 'tremolo', enabled: false, values: { wave: 'sine', rate: 5.5, depth: 50 } },
    { type: 'reverb', enabled: true, values: { decay: 1.2, damping: 40, predelay: 5, mix: 25 } },
  ],
  Ambiente: [
    { type: 'comp', enabled: true, values: { threshold: -30, ratio: 3, attack: 20, release: 300, level: 5 } },
    { type: 'chorus', enabled: true, values: { rate: 0.4, depth: 55, mix: 50 } },
    { type: 'eq', enabled: true, values: { bass: 0, mid: -2, treble: 3, presence: 1, volume: 0 } },
    { type: 'cab', enabled: true, values: { size: '2x12', brightness: 7000 } },
    { type: 'delay', enabled: true, values: { time: 600, feedback: 55, tone: 3000, mix: 35 } },
    { type: 'reverb', enabled: true, values: { decay: 6, damping: 35, predelay: 40, mix: 45 } },
  ],
};
