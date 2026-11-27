// Detecção de afinação por autocorrelação (com interpolação parabólica).
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function detectPitch(buf, sampleRate) {
  const n = buf.length;
  let rms = 0;
  for (let i = 0; i < n; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / n);
  if (rms < 0.005) return -1; // silêncio

  // Faixa útil: ~60 Hz (Si grave de baixo/drop) até ~1400 Hz
  const minLag = Math.floor(sampleRate / 1400);
  const maxLag = Math.min(Math.floor(sampleRate / 60), Math.floor(n / 2));
  const size = n - maxLag;

  const corr = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    let e1 = 0;
    let e2 = 0;
    for (let i = 0; i < size; i++) {
      const a = buf[i];
      const b = buf[i + lag];
      sum += a * b;
      e1 += a * a;
      e2 += b * b;
    }
    corr[lag] = sum / Math.sqrt(e1 * e2 || 1);
  }

  // Primeiro pico que passa de 90% do maior pico (evita erro de oitava)
  // Pula o lóbulo inicial (lags pequenos sempre correlacionam bem)
  let start = minLag;
  while (start < maxLag && corr[start] > 0.3) start++;
  let best = 0;
  for (let lag = start; lag <= maxLag; lag++) best = Math.max(best, corr[lag]);
  if (best < 0.8) return -1;
  let lag = start;
  for (let l = start + 1; l < maxLag; l++) {
    if (corr[l] > best * 0.9 && corr[l] >= corr[l - 1] && corr[l] >= corr[l + 1]) {
      lag = l;
      break;
    }
  }

  const y1 = corr[lag - 1] || corr[lag];
  const y2 = corr[lag];
  const y3 = corr[lag + 1] || corr[lag];
  const denom = y1 - 2 * y2 + y3;
  const shift = denom ? (0.5 * (y1 - y3)) / denom : 0;
  return sampleRate / (lag + shift);
}

export function freqToNote(f, a4 = 440) {
  const midi = 69 + 12 * Math.log2(f / a4);
  const rounded = Math.round(midi);
  return {
    name: NOTES[((rounded % 12) + 12) % 12],
    octave: Math.floor(rounded / 12) - 1,
    cents: Math.round((midi - rounded) * 100),
  };
}
