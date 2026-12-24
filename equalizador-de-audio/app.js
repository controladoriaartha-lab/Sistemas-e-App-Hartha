import { measureLoudness } from './loudness.js';

// ---------- Configuração ----------
const BANDS = [
  { label: '60 Hz', freq: 60, type: 'lowshelf' },
  { label: '250 Hz', freq: 250, type: 'peaking' },
  { label: '1 kHz', freq: 1000, type: 'peaking' },
  { label: '4 kHz', freq: 4000, type: 'peaking' },
  { label: '12 kHz', freq: 12000, type: 'highshelf' },
];

const PRESETS = {
  Plano: [0, 0, 0, 0, 0],
  Clareza: [-1, 0, 1, 3, 3],
  Graves: [5, 3, 0, -1, -1],
  Voz: [-4, -1, 2, 3, 0],
};

const DEFAULTS = { target: -14, normalize: true, compress: true, enabled: true, eq: [0, 0, 0, 0, 0] };
const STORAGE_KEY = 'eq-audio-config-v1';
const COMP_THRESHOLD = -22;
const COMP_RATIO = 3;
const MAX_GAIN_DB = 12;

// ---------- Estado ----------
const $ = (id) => document.getElementById(id);
const audio = $('audio');

const state = { ...DEFAULTS, eq: [...DEFAULTS.eq], tracks: [], current: -1 };
loadSettings();

let ctx = null;     // AudioContext (criado no primeiro toque, exigência dos navegadores)
let nodes = null;   // nós do grafo de áudio
let decodeCtx = null;

const dbToLin = (db) => Math.pow(10, db / 20);
const fmtTime = (s) => {
  if (!Number.isFinite(s)) return '0:00';
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
};
const currentTrack = () => state.tracks[state.current] ?? null;

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    Object.assign(state, DEFAULTS, saved);
    if (!Array.isArray(state.eq) || state.eq.length !== BANDS.length) state.eq = [...DEFAULTS.eq];
  } catch { /* configuração inválida: usa padrões */ }
}

function saveSettings() {
  const { target, normalize, compress, enabled, eq } = state;
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ target, normalize, compress, enabled, eq }));
}

// ---------- Ganho de normalização ----------
// Diferença entre o volume alvo e o volume medido da faixa, limitada para
// que o pico final não passe de -1 dBFS (evita distorção ao aumentar faixas baixas).
function trackGainDb(t) {
  if (!t || !Number.isFinite(t.lufs)) return 0;
  const toTarget = state.target - t.lufs;
  const headroom = -1 - t.peakDb;
  return Math.max(-MAX_GAIN_DB, Math.min(MAX_GAIN_DB, Math.min(toTarget, headroom)));
}

// ---------- Grafo de áudio ----------
function ensureGraph() {
  if (ctx) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  ctx = new AC();

  const source = ctx.createMediaElementSource(audio);

  const norm = ctx.createGain();

  const highpass = ctx.createBiquadFilter();
  highpass.type = 'highpass';
  highpass.frequency.value = 30; // tira o ronco de frequências muito baixas
  highpass.Q.value = 0.707;

  const eq = BANDS.map((b) => {
    const f = ctx.createBiquadFilter();
    f.type = b.type;
    f.frequency.value = b.freq;
    f.Q.value = 1;
    return f;
  });

  const comp = ctx.createDynamicsCompressor();
  comp.knee.value = 12;
  comp.attack.value = 0.01;
  comp.release.value = 0.25;

  // Limitador de segurança no fim da cadeia
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.1;

  const chain = [source, norm, highpass, ...eq, comp, limiter, ctx.destination];
  for (let i = 0; i < chain.length - 1; i++) chain[i].connect(chain[i + 1]);

  nodes = { norm, eq, comp };
  applyAll();
}

// Reaplica todos os ajustes ao grafo (faixa atual, EQ, compressão, bypass)
function applyAll() {
  if (nodes && ctx) {
    const t = ctx.currentTime;
    const tc = 0.05;
    const on = state.enabled;

    const gainDb = on && state.normalize ? trackGainDb(currentTrack()) : 0;
    nodes.norm.gain.setTargetAtTime(dbToLin(gainDb), t, tc);

    nodes.eq.forEach((f, i) => f.gain.setTargetAtTime(on ? state.eq[i] : 0, t, tc));

    const compOn = on && state.compress;
    nodes.comp.threshold.setTargetAtTime(compOn ? COMP_THRESHOLD : 0, t, tc);
    nodes.comp.ratio.setTargetAtTime(compOn ? COMP_RATIO : 1, t, tc);
  }
  updateNowInfo();
}

// ---------- Análise de volume ----------
async function decodeAudio(file) {
  const data = await file.arrayBuffer();
  if (!decodeCtx) {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    decodeCtx = new OAC(1, 1, 48000);
  }
  return decodeCtx.decodeAudioData(data);
}

async function analyze(t) {
  t.status = 'analisando';
  renderList();
  try {
    await new Promise((r) => setTimeout(r, 0)); // deixa a tela atualizar
    const buffer = await decodeAudio(t.file);
    const { integrated, peakDb } = measureLoudness(buffer);
    Object.assign(t, { lufs: integrated, peakDb, status: 'pronta' });
  } catch (err) {
    t.status = 'erro';
    t.error = err?.message || 'arquivo não pôde ser lido';
  }
  renderList();
  if (currentTrack() === t) applyAll();
}

function isAudioFile(file) {
  return file.type.startsWith('audio/') || /\.(mp3|m4a|aac|wav|ogg|flac)$/i.test(file.name);
}

async function addFiles(fileList) {
  const added = [...fileList].filter(isAudioFile).map((file) => ({
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    name: file.name.replace(/\.[^.]+$/, ''),
    file,
    url: URL.createObjectURL(file),
    lufs: null,
    peakDb: null,
    status: 'na fila',
    error: '',
  }));
  if (!added.length) return;
  state.tracks.push(...added);
  renderList();
  for (const t of added) await analyze(t);
}

// ---------- Reprodução ----------
async function playTrack(i) {
  const t = state.tracks[i];
  if (!t) return;
  state.current = i;
  ensureGraph();
  if (ctx.state === 'suspended') await ctx.resume();
  audio.src = t.url;
  applyAll();
  setMediaSession(t);
  renderList();
  try {
    await audio.play();
  } catch (err) {
    $('nowInfo').textContent = `Não foi possível tocar: ${err.message}`;
  }
}

function removeTrack(i) {
  const [removed] = state.tracks.splice(i, 1);
  URL.revokeObjectURL(removed.url);
  if (i === state.current) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    state.current = -1;
  } else if (i < state.current) {
    state.current -= 1;
  }
  renderList();
  updateNowInfo();
}

function updateNowInfo() {
  const t = currentTrack();
  $('nowTitle').textContent = t ? t.name : 'Nenhuma faixa tocando';
  if (!t) {
    $('nowInfo').textContent = '';
    return;
  }
  const gain = trackGainDb(t);
  const sign = gain >= 0 ? '+' : '';
  const aplicado = state.enabled && state.normalize;
  $('nowInfo').textContent = aplicado
    ? `Ajuste de volume agora: ${sign}${gain.toFixed(1)} dB`
    : 'Tocando sem ajuste de volume (tratamento desligado)';
}

function setMediaSession(t) {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({ title: t.name, artist: 'Equalizador de Áudio' });
}

function nextTrack() {
  if (state.current + 1 < state.tracks.length) playTrack(state.current + 1);
}

function prevTrack() {
  if (audio.currentTime > 3 || state.current <= 0) audio.currentTime = 0;
  else playTrack(state.current - 1);
}

async function togglePlay() {
  if (state.current < 0) {
    if (state.tracks.length) playTrack(0);
    return;
  }
  ensureGraph();
  if (ctx.state === 'suspended') await ctx.resume();
  if (audio.paused) audio.play().catch(() => {});
  else audio.pause();
}

// ---------- Interface ----------
function renderList() {
  const list = $('list');
  list.replaceChildren();

  state.tracks.forEach((t, i) => {
    const li = document.createElement('li');
    li.className = `track ${t.status === 'erro' ? 'erro' : ''} ${i === state.current ? 'active' : ''}`;
    li.addEventListener('click', () => playTrack(i));

    const info = document.createElement('div');
    info.className = 'tinfo';
    const name = document.createElement('div');
    name.className = 'tname';
    name.textContent = t.name;
    const meta = document.createElement('div');
    meta.className = 'tmeta';
    meta.textContent = trackMetaText(t);
    info.append(name, meta);

    const del = document.createElement('button');
    del.className = 'small danger';
    del.textContent = '✕';
    del.setAttribute('aria-label', `Remover ${t.name}`);
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      removeTrack(state.tracks.indexOf(t));
    });

    li.append(info, del);
    list.append(li);
  });

  $('emptyHint').hidden = state.tracks.length > 0;
  $('count').textContent = state.tracks.length ? `(${state.tracks.length})` : '';
  updateNowInfo();
}

function trackMetaText(t) {
  if (t.status === 'erro') return `Não foi possível ler: ${t.error}`;
  if (t.status !== 'pronta') return t.status === 'analisando' ? 'Analisando volume…' : 'Na fila';
  const lufs = Number.isFinite(t.lufs) ? `${t.lufs.toFixed(1)} LUFS` : 'silêncio';
  const gain = trackGainDb(t);
  const sign = gain >= 0 ? '+' : '';
  return `${lufs} · ajuste previsto ${sign}${gain.toFixed(1)} dB`;
}

function buildBands() {
  const container = $('bands');
  container.replaceChildren();
  BANDS.forEach((b, i) => {
    const row = document.createElement('div');
    row.className = 'band';

    const label = document.createElement('label');
    label.textContent = b.label;
    label.htmlFor = `band-${i}`;

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.id = `band-${i}`;
    slider.min = -12;
    slider.max = 12;
    slider.step = 0.5;
    slider.value = state.eq[i];

    const out = document.createElement('output');
    out.textContent = formatDb(state.eq[i]);

    slider.addEventListener('input', () => {
      state.eq[i] = Number(slider.value);
      out.textContent = formatDb(state.eq[i]);
      markActivePreset();
      saveSettings();
      applyAll();
    });

    row.append(label, slider, out);
    container.append(row);
  });
}

function formatDb(v) {
  return `${v > 0 ? '+' : ''}${Number(v).toFixed(1)} dB`;
}

function buildPresets() {
  const container = $('presets');
  container.replaceChildren();
  Object.entries(PRESETS).forEach(([name, values]) => {
    const btn = document.createElement('button');
    btn.className = 'ghost small';
    btn.textContent = name;
    btn.dataset.preset = name;
    btn.addEventListener('click', () => {
      state.eq = [...values];
      buildBands();
      markActivePreset();
      saveSettings();
      applyAll();
    });
    container.append(btn);
  });
  markActivePreset();
}

function markActivePreset() {
  document.querySelectorAll('#presets button').forEach((btn) => {
    const match = PRESETS[btn.dataset.preset].every((v, i) => v === state.eq[i]);
    btn.setAttribute('aria-pressed', String(match));
  });
}

function syncControls() {
  $('normToggle').checked = state.normalize;
  $('compToggle').checked = state.compress;
  $('enabledToggle').checked = state.enabled;
  $('target').value = state.target;
  $('targetVal').textContent = state.target;
}

function bindControls() {
  const toggle = (id, key) => $(id).addEventListener('change', (e) => {
    state[key] = e.target.checked;
    saveSettings();
    applyAll();
    renderList();
  });
  toggle('normToggle', 'normalize');
  toggle('compToggle', 'compress');
  toggle('enabledToggle', 'enabled');

  $('target').addEventListener('input', (e) => {
    state.target = Number(e.target.value);
    $('targetVal').textContent = state.target;
    saveSettings();
    applyAll();
    renderList();
  });

  // Arquivos
  $('addBtn').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', (e) => {
    addFiles(e.target.files);
    e.target.value = '';
  });

  // Arrastar e soltar (desktop)
  const dz = $('dropZone');
  ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => {
    e.preventDefault();
    dz.classList.add('over');
  }));
  ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, () => dz.classList.remove('over')));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    addFiles(e.dataTransfer.files);
  });
  // Evita que soltar fora da área abra o arquivo no navegador
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  // Transporte
  $('playBtn').addEventListener('click', togglePlay);
  $('nextBtn').addEventListener('click', nextTrack);
  $('prevBtn').addEventListener('click', prevTrack);

  audio.addEventListener('play', () => { $('playBtn').textContent = '⏸'; $('playBtn').setAttribute('aria-label', 'Pausar'); });
  audio.addEventListener('pause', () => { $('playBtn').textContent = '▶'; $('playBtn').setAttribute('aria-label', 'Tocar'); });
  audio.addEventListener('ended', nextTrack);
  audio.addEventListener('loadedmetadata', () => { $('tDur').textContent = fmtTime(audio.duration); });
  audio.addEventListener('timeupdate', () => {
    $('tCur').textContent = fmtTime(audio.currentTime);
    if (Number.isFinite(audio.duration)) $('seek').value = (audio.currentTime / audio.duration) * 1000;
  });
  $('seek').addEventListener('input', (e) => {
    if (Number.isFinite(audio.duration)) audio.currentTime = (e.target.value / 1000) * audio.duration;
  });
  audio.addEventListener('error', () => {
    $('nowInfo').textContent = 'Erro ao carregar esta faixa.';
  });

  if ('mediaSession' in navigator) {
    const h = navigator.mediaSession;
    h.setActionHandler('play', togglePlay);
    h.setActionHandler('pause', togglePlay);
    h.setActionHandler('previoustrack', prevTrack);
    h.setActionHandler('nexttrack', nextTrack);
  }
}

// ---------- Instalação (PWA) ----------
function setupInstall() {
  let deferred = null;
  const btn = $('installBtn');

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    btn.hidden = false;
  });
  btn.addEventListener('click', async () => {
    if (!deferred) return;
    deferred.prompt();
    await deferred.userChoice;
    deferred = null;
    btn.hidden = true;
  });
  window.addEventListener('appinstalled', () => { btn.hidden = true; });

  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (isIOS && !isStandalone) $('iosHint').hidden = false;
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* funciona sem offline */ });
  }
}

// ---------- Início ----------
syncControls();
buildBands();
buildPresets();
bindControls();
setupInstall();
registerServiceWorker();
renderList();
