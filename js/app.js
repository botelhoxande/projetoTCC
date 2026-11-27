import { createEffect, loadWorklets, EFFECT_LABELS } from './effects.js';
import { FACTORY_PRESETS } from './presets.js';
import { detectPitch, freqToNote } from './tuner.js';

const $ = (sel) => document.querySelector(sel);
const LS_CURRENT = 'gfx.current';
const LS_PRESETS = 'gfx.presets';
const LS_SETTINGS = 'gfx.settings';

function lsGet(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch (_) {
    return fallback;
  }
}
function lsSet(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (_) {}
}

// ---------------------------------------------------------------------------
// Motor de áudio
// ---------------------------------------------------------------------------
const engine = {
  ctx: null,
  stream: null,
  source: null,
  splitter: null,
  chL: null,
  chR: null,
  mono: null,
  inputGain: null,
  master: null,
  muteGain: null,
  analyserIn: null,
  analyserOut: null,
  recDest: null,
  effects: [],
};

const settings = Object.assign(
  { inputId: 'default', outputId: 'default', channel: 'L', inputGain: 0, master: -6 },
  lsGet(LS_SETTINGS, {})
);

function saveSettings() {
  lsSet(LS_SETTINGS, settings);
}

async function startAudio() {
  if (engine.ctx) return;
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  engine.ctx = ctx;
  await loadWorklets(ctx);

  engine.splitter = ctx.createChannelSplitter(2);
  engine.chL = ctx.createGain();
  engine.chR = ctx.createGain();
  engine.mono = ctx.createGain();
  engine.mono.channelCount = 1;
  engine.mono.channelCountMode = 'explicit';
  engine.inputGain = ctx.createGain();
  engine.master = ctx.createGain();
  engine.muteGain = ctx.createGain();
  engine.analyserIn = ctx.createAnalyser();
  engine.analyserIn.fftSize = 4096;
  engine.analyserOut = ctx.createAnalyser();
  engine.analyserOut.fftSize = 2048;
  engine.recDest = ctx.createMediaStreamDestination();

  engine.splitter.connect(engine.chL, 0);
  engine.splitter.connect(engine.chR, 1);
  engine.chL.connect(engine.mono);
  engine.chR.connect(engine.mono);
  engine.mono.connect(engine.inputGain);
  engine.inputGain.connect(engine.analyserIn);
  engine.master.connect(engine.analyserOut);
  engine.master.connect(engine.recDest);
  engine.master.connect(engine.muteGain).connect(ctx.destination);

  applyChannel();
  setInputGain(settings.inputGain);
  setMaster(settings.master);

  await openInput(settings.inputId);
  await refreshDevices();
  if (settings.outputId !== 'default') await setOutput(settings.outputId);

  loadChain(lsGet(LS_CURRENT, null) || FACTORY_PRESETS['Crunch']);
  requestAnimationFrame(tick);
  updateLatency();
  setStatus('Áudio ligado');
  document.body.classList.add('running');
}

async function openInput(deviceId) {
  if (engine.stream) engine.stream.getTracks().forEach((t) => t.stop());
  if (engine.source) engine.source.disconnect();
  const constraints = {
    audio: {
      deviceId: deviceId && deviceId !== 'default' ? { exact: deviceId } : undefined,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: { ideal: 2 },
      latency: 0,
    },
  };
  try {
    engine.stream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch (err) {
    if (deviceId !== 'default') {
      // dispositivo salvo sumiu: volta para o padrão
      settings.inputId = 'default';
      saveSettings();
      return openInput('default');
    }
    throw err;
  }
  engine.source = engine.ctx.createMediaStreamSource(engine.stream);
  engine.source.connect(engine.splitter);
  const track = engine.stream.getAudioTracks()[0];
  $('#inputName').textContent = track ? track.label : '';
}

async function setOutput(deviceId) {
  if (!engine.ctx || typeof engine.ctx.setSinkId !== 'function') return;
  try {
    await engine.ctx.setSinkId(deviceId === 'default' ? '' : deviceId);
    settings.outputId = deviceId;
    saveSettings();
    updateLatency();
  } catch (err) {
    setStatus('Não foi possível trocar a saída: ' + err.message, true);
  }
}

async function refreshDevices() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const fill = (sel, kind, current) => {
    sel.innerHTML = '';
    const list = devices.filter((d) => d.kind === kind);
    for (const d of list) {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label || (kind === 'audioinput' ? 'Entrada ' : 'Saída ') + (sel.length + 1);
      if (d.deviceId === current) opt.selected = true;
      sel.appendChild(opt);
    }
  };
  fill($('#inputSelect'), 'audioinput', settings.inputId);
  fill($('#outputSelect'), 'audiooutput', settings.outputId);
  if (typeof AudioContext.prototype.setSinkId !== 'function') {
    $('#outputSelect').disabled = true;
    $('#outputSelect').title = 'Seu navegador não permite escolher a saída. Use o Chrome ou o Edge.';
  }
}

function applyChannel() {
  if (!engine.ctx) return;
  const c = settings.channel;
  const t = engine.ctx.currentTime;
  engine.chL.gain.setTargetAtTime(c === 'R' ? 0 : c === 'mix' ? 0.5 : 1, t, 0.02);
  engine.chR.gain.setTargetAtTime(c === 'L' ? 0 : c === 'mix' ? 0.5 : 1, t, 0.02);
}

function setInputGain(db) {
  settings.inputGain = db;
  if (engine.ctx) engine.inputGain.gain.setTargetAtTime(Math.pow(10, db / 20), engine.ctx.currentTime, 0.02);
  $('#inputGainVal').textContent = (db > 0 ? '+' : '') + db + ' dB';
}

function setMaster(db) {
  settings.master = db;
  if (engine.ctx) engine.master.gain.setTargetAtTime(Math.pow(10, db / 20), engine.ctx.currentTime, 0.02);
  $('#masterVal').textContent = (db > 0 ? '+' : '') + db + ' dB';
}

function updateLatency() {
  const c = engine.ctx;
  if (!c) return;
  const ms = ((c.baseLatency || 0) + (c.outputLatency || 0)) * 1000;
  $('#latency').textContent = ms > 0 ? `~${ms.toFixed(1)} ms (saída) · ${c.sampleRate} Hz` : `${c.sampleRate} Hz`;
}

// ---------------------------------------------------------------------------
// Cadeia de efeitos
// ---------------------------------------------------------------------------
function rewire() {
  engine.inputGain.disconnect();
  engine.inputGain.connect(engine.analyserIn);
  for (const fx of engine.effects) fx.output.disconnect();
  let prev = engine.inputGain;
  for (const fx of engine.effects) {
    prev.connect(fx.input);
    prev = fx.output;
  }
  prev.connect(engine.master);
  persist();
}

function loadChain(list) {
  for (const fx of engine.effects) fx.dispose();
  engine.effects = list.map((s) => createEffect(engine.ctx, s.type, s));
  rewire();
  renderBoard();
}

function addEffect(type) {
  const fx = createEffect(engine.ctx, type);
  engine.effects.push(fx);
  rewire();
  renderBoard();
}

function removeEffect(i) {
  const [fx] = engine.effects.splice(i, 1);
  rewire();
  fx.dispose();
  renderBoard();
}

function moveEffect(i, dir) {
  const j = i + dir;
  if (j < 0 || j >= engine.effects.length) return;
  const arr = engine.effects;
  [arr[i], arr[j]] = [arr[j], arr[i]];
  rewire();
  renderBoard();
}

function toggleEffect(i) {
  const fx = engine.effects[i];
  if (!fx) return;
  fx.setEnabled(!fx.enabled);
  const card = document.querySelectorAll('.pedal')[i];
  if (card) card.classList.toggle('off', !fx.enabled);
  persist();
}

function chainState() {
  return engine.effects.map((fx) => fx.toJSON());
}

let persistTimer = null;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => lsSet(LS_CURRENT, chainState()), 200);
}

// ---------------------------------------------------------------------------
// Interface dos pedais
// ---------------------------------------------------------------------------
function formatValue(p, v) {
  if (p.type === 'select') return '';
  const n = Number(v);
  const txt = Math.abs(n) >= 100 || Number.isInteger(n) ? String(Math.round(n)) : n.toFixed(p.step < 0.1 ? 2 : 1);
  return txt + (p.unit ? ' ' + p.unit : '');
}

function renderBoard() {
  const board = $('#board');
  board.innerHTML = '';
  if (!engine.effects.length) {
    board.innerHTML = '<p class="empty">Nenhum pedal na cadeia. Adicione um efeito acima.</p>';
    return;
  }
  engine.effects.forEach((fx, i) => {
    const card = document.createElement('section');
    card.className = 'pedal' + (fx.enabled ? '' : ' off');
    card.style.setProperty('--accent', fx.color);

    const head = document.createElement('header');
    head.innerHTML = `
      <span class="slot" title="Tecla de atalho">${i < 9 ? i + 1 : ''}</span>
      <h3>${fx.name}</h3>
      <div class="tools">
        <button class="icon" data-act="left" title="Mover para antes" ${i === 0 ? 'disabled' : ''}>&#9664;</button>
        <button class="icon" data-act="right" title="Mover para depois" ${i === engine.effects.length - 1 ? 'disabled' : ''}>&#9654;</button>
        <button class="icon" data-act="remove" title="Remover pedal">&#10005;</button>
      </div>`;
    head.querySelector('[data-act=left]').onclick = () => moveEffect(i, -1);
    head.querySelector('[data-act=right]').onclick = () => moveEffect(i, 1);
    head.querySelector('[data-act=remove]').onclick = () => removeEffect(i);
    card.appendChild(head);

    const body = document.createElement('div');
    body.className = 'controls';
    for (const p of fx.params) {
      const row = document.createElement('label');
      row.className = 'control';
      const name = document.createElement('span');
      name.className = 'cname';
      name.textContent = p.label;
      const val = document.createElement('span');
      val.className = 'cval';
      row.append(name);
      if (p.type === 'select') {
        const sel = document.createElement('select');
        for (const o of p.options) {
          const opt = document.createElement('option');
          opt.value = o;
          opt.textContent = o;
          if (o === fx.values[p.key]) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.onchange = () => {
          fx.set(p.key, sel.value);
          persist();
        };
        row.append(sel);
      } else {
        const range = document.createElement('input');
        range.type = 'range';
        range.min = p.min;
        range.max = p.max;
        range.step = p.step;
        range.value = fx.values[p.key];
        val.textContent = formatValue(p, range.value);
        range.oninput = () => {
          const v = parseFloat(range.value);
          fx.set(p.key, v);
          val.textContent = formatValue(p, v);
          persist();
        };
        range.ondblclick = () => {
          range.value = p.value;
          range.oninput();
        };
        row.append(val, range);
      }
      body.appendChild(row);
    }
    card.appendChild(body);

    const foot = document.createElement('button');
    foot.className = 'footswitch';
    foot.innerHTML = '<span class="led"></span><span>ON / OFF</span>';
    foot.onclick = () => toggleEffect(i);
    card.appendChild(foot);

    board.appendChild(card);
  });
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------
function userPresets() {
  return lsGet(LS_PRESETS, {});
}

function renderPresetSelect(selected) {
  const sel = $('#presetSelect');
  sel.innerHTML = '<option value="">— escolha um preset —</option>';
  const addGroup = (label, obj, prefix) => {
    const g = document.createElement('optgroup');
    g.label = label;
    for (const name of Object.keys(obj)) {
      const o = document.createElement('option');
      o.value = prefix + name;
      o.textContent = name;
      if (o.value === selected) o.selected = true;
      g.appendChild(o);
    }
    if (g.children.length) sel.appendChild(g);
  };
  addGroup('Meus presets', userPresets(), 'u:');
  addGroup('Fábrica', FACTORY_PRESETS, 'f:');
}

function loadPresetByValue(value) {
  if (!value || !engine.ctx) return;
  const name = value.slice(2);
  const list = value.startsWith('u:') ? userPresets()[name] : FACTORY_PRESETS[name];
  if (list) {
    loadChain(list);
    setStatus(`Preset "${name}" carregado`);
  }
}

function savePreset() {
  const current = $('#presetSelect').value;
  const suggestion = current.startsWith('u:') ? current.slice(2) : '';
  const name = prompt('Nome do preset:', suggestion);
  if (!name) return;
  const all = userPresets();
  all[name] = chainState();
  lsSet(LS_PRESETS, all);
  renderPresetSelect('u:' + name);
  setStatus(`Preset "${name}" salvo`);
}

function deletePreset() {
  const v = $('#presetSelect').value;
  if (!v.startsWith('u:')) return setStatus('Só dá para apagar presets seus.', true);
  const name = v.slice(2);
  if (!confirm(`Apagar o preset "${name}"?`)) return;
  const all = userPresets();
  delete all[name];
  lsSet(LS_PRESETS, all);
  renderPresetSelect('');
}

function exportPresets() {
  const data = { version: 1, current: chainState(), presets: userPresets() };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'meus-presets-guitarra.json';
  a.click();
  URL.revokeObjectURL(a.href);
}

async function importPresets(file) {
  try {
    const data = JSON.parse(await file.text());
    const all = Object.assign(userPresets(), data.presets || {});
    lsSet(LS_PRESETS, all);
    renderPresetSelect('');
    setStatus(`${Object.keys(data.presets || {}).length} preset(s) importado(s)`);
  } catch (err) {
    setStatus('Arquivo inválido: ' + err.message, true);
  }
}

// ---------------------------------------------------------------------------
// Medidores, afinador e gravação
// ---------------------------------------------------------------------------
const bufIn = new Float32Array(4096);
const bufOut = new Float32Array(2048);
let tunerOn = false;
let lastTuner = 0;
let clipUntil = 0;

function peakDb(an, buf) {
  an.getFloatTimeDomainData(buf);
  let peak = 0;
  for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
  return { peak, db: 20 * Math.log10(peak || 1e-8) };
}

function drawMeter(el, db) {
  const pct = Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
  el.style.width = pct + '%';
}

function tick(now) {
  const i = peakDb(engine.analyserIn, bufIn);
  const o = peakDb(engine.analyserOut, bufOut);
  drawMeter($('#meterIn'), i.db);
  drawMeter($('#meterOut'), o.db);
  if (o.peak >= 0.99 || i.peak >= 0.99) clipUntil = now + 800;
  $('#clip').classList.toggle('on', now < clipUntil);

  if (tunerOn && now - lastTuner > 60) {
    lastTuner = now;
    const f = detectPitch(bufIn, engine.ctx.sampleRate);
    if (f > 0) {
      const n = freqToNote(f);
      $('#tunerNote').textContent = n.name;
      $('#tunerOct').textContent = n.octave;
      $('#tunerFreq').textContent = f.toFixed(1) + ' Hz';
      $('#tunerCents').textContent = (n.cents > 0 ? '+' : '') + n.cents + ' cents';
      $('#needle').style.transform = `rotate(${Math.max(-50, Math.min(50, n.cents)) * 0.9}deg)`;
      $('#tuner').classList.toggle('in-tune', Math.abs(n.cents) <= 4);
    }
  }
  requestAnimationFrame(tick);
}

function setTuner(on) {
  tunerOn = on;
  $('#tuner').hidden = !on;
  $('#tunerBtn').classList.toggle('active', on);
  // Durante a afinação, corta o som (como numa pedaleira de verdade)
  if (engine.ctx) engine.muteGain.gain.setTargetAtTime(on ? 0 : 1, engine.ctx.currentTime, 0.02);
}

let recorder = null;
let chunks = [];
function toggleRecord() {
  const btn = $('#recBtn');
  if (recorder && recorder.state === 'recording') {
    recorder.stop();
    return;
  }
  chunks = [];
  recorder = new MediaRecorder(engine.recDest.stream);
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => {
    const blob = new Blob(chunks, { type: recorder.mimeType });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const ext = recorder.mimeType.includes('ogg') ? 'ogg' : 'webm';
    a.download = `gravacao-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${ext}`;
    a.click();
    btn.classList.remove('active');
    btn.textContent = 'Gravar';
    setStatus('Gravação salva em Downloads');
  };
  recorder.start();
  btn.classList.add('active');
  btn.textContent = 'Parar gravação';
}

// ---------------------------------------------------------------------------
// Diagnóstico: mede a entrada por 5 s e gera um relatório para colar no chat
// ---------------------------------------------------------------------------
async function runDiagnostics() {
  const btn = $('#diagBtn');
  btn.disabled = true;
  const lines = [];
  const add = (k, v) => lines.push(`${k}: ${v}`);
  try {
    add('Navegador', navigator.userAgent);
    add('Contexto seguro', window.isSecureContext);
    if (!engine.ctx) await startAudio();
    const c = engine.ctx;
    add('Taxa de amostragem', c.sampleRate + ' Hz');
    add('Latência base', ((c.baseLatency || 0) * 1000).toFixed(1) + ' ms');
    add('Latência de saída', ((c.outputLatency || 0) * 1000).toFixed(1) + ' ms');
    add('Escolha de saída suportada', typeof c.setSinkId === 'function');

    const devs = await navigator.mediaDevices.enumerateDevices();
    lines.push('', 'Entradas:');
    devs.filter((d) => d.kind === 'audioinput').forEach((d) => lines.push('  - ' + d.label));
    lines.push('Saídas:');
    devs.filter((d) => d.kind === 'audiooutput').forEach((d) => lines.push('  - ' + d.label));

    const track = engine.stream.getAudioTracks()[0];
    const s = track.getSettings ? track.getSettings() : {};
    lines.push('');
    add('Entrada em uso', track.label);
    add('Canais', s.channelCount);
    add('Taxa da entrada', s.sampleRate);
    add('Latência da entrada', s.latency !== undefined ? (s.latency * 1000).toFixed(1) + ' ms' : 'n/d');
    add('Cancelamento de eco / ruído / ganho auto', `${s.echoCancellation} / ${s.noiseSuppression} / ${s.autoGainControl}`);
    add('Canal escolhido no app', settings.channel);

    // Mede pico e RMS de cada canal enquanto a pessoa toca
    setStatus('Diagnóstico: toque a guitarra por 5 segundos...');
    const split = c.createChannelSplitter(2);
    const an = [c.createAnalyser(), c.createAnalyser()];
    engine.source.connect(split);
    split.connect(an[0], 0);
    split.connect(an[1], 1);
    const buf = new Float32Array(2048);
    const stat = [{ peak: 0, sum: 0, n: 0 }, { peak: 0, sum: 0, n: 0 }];
    const end = performance.now() + 5000;
    while (performance.now() < end) {
      for (let ch = 0; ch < 2; ch++) {
        an[ch].getFloatTimeDomainData(buf);
        for (const x of buf) {
          stat[ch].peak = Math.max(stat[ch].peak, Math.abs(x));
          stat[ch].sum += x * x;
          stat[ch].n++;
        }
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    engine.source.disconnect(split);
    const db = (v) => (v > 0 ? (20 * Math.log10(v)).toFixed(1) + ' dBFS' : 'silêncio');
    lines.push('');
    ['Esquerdo (1)', 'Direito (2)'].forEach((name, ch) => {
      add(`Canal ${name}`, `pico ${db(stat[ch].peak)}, RMS ${db(Math.sqrt(stat[ch].sum / stat[ch].n))}`);
    });
    add('Pedais na cadeia', engine.effects.map((f) => f.name + (f.enabled ? '' : ' (off)')).join(' > '));
  } catch (err) {
    add('ERRO', err.name + ': ' + err.message);
  }
  const report = '=== Diagnóstico Pedalboard Digital ===\n' + lines.join('\n');
  console.log(report);
  $('#diagText').value = report;
  $('#diagDialog').showModal();
  $('#diagText').select();
  try {
    await navigator.clipboard.writeText(report);
    setStatus('Relatório copiado. Cole no chat com Ctrl+V.');
  } catch (_) {
    setStatus('Selecione o texto da janela e copie com Ctrl+C.');
  }
  btn.disabled = false;
}

// ---------------------------------------------------------------------------
// Ligações da interface
// ---------------------------------------------------------------------------
function setStatus(msg, isError) {
  const el = $('#status');
  el.textContent = msg;
  el.classList.toggle('error', !!isError);
}

function init() {
  const addSel = $('#addSelect');
  for (const [type, label] of Object.entries(EFFECT_LABELS)) {
    const o = document.createElement('option');
    o.value = type;
    o.textContent = label;
    addSel.appendChild(o);
  }

  $('#inputGain').value = settings.inputGain;
  $('#master').value = settings.master;
  $('#channelSelect').value = settings.channel;
  setInputGain(settings.inputGain);
  setMaster(settings.master);
  renderPresetSelect('');

  $('#startBtn').onclick = async () => {
    try {
      $('#startBtn').disabled = true;
      setStatus('Pedindo acesso ao áudio...');
      await startAudio();
    } catch (err) {
      $('#startBtn').disabled = false;
      setStatus('Erro ao abrir o áudio: ' + err.message, true);
      console.error(err);
    }
  };

  $('#inputSelect').onchange = async (e) => {
    settings.inputId = e.target.value;
    saveSettings();
    await openInput(settings.inputId);
  };
  $('#outputSelect').onchange = (e) => setOutput(e.target.value);
  $('#channelSelect').onchange = (e) => {
    settings.channel = e.target.value;
    saveSettings();
    applyChannel();
  };
  $('#inputGain').oninput = (e) => {
    setInputGain(parseFloat(e.target.value));
    saveSettings();
  };
  $('#master').oninput = (e) => {
    setMaster(parseFloat(e.target.value));
    saveSettings();
  };

  $('#addBtn').onclick = () => engine.ctx && addSel.value && addEffect(addSel.value);
  $('#presetSelect').onchange = (e) => loadPresetByValue(e.target.value);
  $('#saveBtn').onclick = savePreset;
  $('#deleteBtn').onclick = deletePreset;
  $('#exportBtn').onclick = exportPresets;
  $('#importBtn').onclick = () => $('#importFile').click();
  $('#importFile').onchange = (e) => e.target.files[0] && importPresets(e.target.files[0]);
  $('#tunerBtn').onclick = () => setTuner(!tunerOn);
  $('#recBtn').onclick = () => engine.ctx && toggleRecord();
  $('#diagBtn').onclick = runDiagnostics;

  // Atalhos: 1-9 liga/desliga pedais, T = afinador
  window.addEventListener('keydown', (e) => {
    if (e.target.matches('input[type=text], select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[1-9]$/.test(e.key)) toggleEffect(parseInt(e.key, 10) - 1);
    if (e.key === 't' || e.key === 'T') setTuner(!tunerOn);
  });

  navigator.mediaDevices?.addEventListener?.('devicechange', () => engine.ctx && refreshDevices());

  if (!window.isSecureContext || !navigator.mediaDevices) {
    setStatus('Abra pelo script iniciar (endereço http://localhost) para o navegador liberar o áudio.', true);
  }
}

init();
