'use strict';

const { versionAtLeast, clamp } = require('../../util/text');

/**
 * Minecraft `options.txt` reader/writer and graphics presets.
 *
 * The file is a flat list of `key:value` lines. Only keys that already exist
 * in the file are modified, so a preset can never introduce an option the
 * running game version does not understand.
 */

function parseOptions(text) {
  const source = String(text == null ? '' : text);
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const lines = source.split(/\r?\n/);
  const entries = [];
  const index = new Map();

  lines.forEach((raw, i) => {
    const colon = raw.indexOf(':');
    if (colon <= 0) {
      entries.push({ type: 'other', raw });
      return;
    }
    const key = raw.slice(0, colon);
    const value = raw.slice(colon + 1);
    entries.push({ type: 'kv', key, value, raw });
    index.set(key, i);
  });

  return {
    entries,
    index,
    newline,
    trailingNewline: /\n$/.test(source),
    get(key) {
      const i = index.get(key);
      return i === undefined ? undefined : entries[i].value;
    },
    has(key) {
      return index.has(key);
    },
    set(key, value) {
      const i = index.get(key);
      if (i === undefined) {
        entries.push({ type: 'kv', key, value: String(value), raw: `${key}:${value}` });
        index.set(key, entries.length - 1);
        return;
      }
      entries[i].value = String(value);
      entries[i].raw = `${key}:${value}`;
    },
  };
}

function serializeOptions(doc) {
  let out = doc.entries.map((e) => e.raw).join(doc.newline);
  if (doc.trailingNewline && !out.endsWith(doc.newline)) out += doc.newline;
  return out;
}

function parseValue(raw) {
  const v = String(raw);
  if (v === 'true') return { type: 'bool', value: true };
  if (v === 'false') return { type: 'bool', value: false };
  if (/^-?\d+$/.test(v)) return { type: 'num', value: Number(v) };
  if (/^-?\d*\.\d+$/.test(v)) return { type: 'num', value: Number(v) };
  return { type: 'str', value: v };
}

function formatValue(value) {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
  return String(value);
}

/**
 * Presets. `clouds` is a pseudo key resolved to whichever cloud option the
 * game version uses (`renderClouds` or `cloudsStatus`).
 */
const PRESETS = {
  maxFps: {
    id: 'maxFps',
    label: 'Maksimum FPS',
    description: 'En yüksek kare hızı için görsel kaliteyi düşürür. Rekabetçi oyun ve zayıf donanım için.',
    values: {
      renderDistance: 6,
      simulationDistance: 6,
      graphicsMode: 0,
      graphicsPreset: 'fast',
      particles: 2,
      ao: false,
      clouds: 'off',
      entityDistanceScaling: 0.5,
      entityShadows: false,
      mipmapLevels: 0,
      enableVsync: false,
      bobView: false,
      biomeBlendRadius: 0,
      prioritizeChunkUpdates: 0,
      cutoutLeaves: false,
      chunkSectionFadeInTime: 0,
      vignette: false,
      maxAnisotropyBit: 1,
      textureFiltering: 0,
    },
  },
  balanced: {
    id: 'balanced',
    label: 'Dengeli',
    description: 'Görüntüyü korurken FPS artışı sağlar. Günlük oyun için önerilen ayar.',
    values: {
      renderDistance: 10,
      simulationDistance: 8,
      graphicsMode: 0,
      graphicsPreset: 'fast',
      particles: 1,
      ao: true,
      clouds: 'fast',
      entityDistanceScaling: 0.75,
      entityShadows: true,
      mipmapLevels: 2,
      enableVsync: false,
      bobView: true,
      biomeBlendRadius: 2,
      prioritizeChunkUpdates: 0,
      cutoutLeaves: true,
      chunkSectionFadeInTime: 0.5,
      vignette: true,
      maxAnisotropyBit: 2,
      textureFiltering: 1,
    },
  },
  quality: {
    id: 'quality',
    label: 'Yüksek Kalite',
    description: 'Görselliği öne alır. Güçlü donanımda kayıt veya fotoğraf için.',
    values: {
      renderDistance: 16,
      simulationDistance: 12,
      graphicsMode: 1,
      graphicsPreset: 'fancy',
      particles: 0,
      ao: true,
      clouds: 'fancy',
      entityDistanceScaling: 1.0,
      entityShadows: true,
      mipmapLevels: 4,
      bobView: true,
      biomeBlendRadius: 4,
      prioritizeChunkUpdates: 0,
      cutoutLeaves: true,
      chunkSectionFadeInTime: 1.0,
      vignette: true,
      maxAnisotropyBit: 3,
      textureFiltering: 2,
    },
  },
};

/** Human readable labels used by the UI when showing current values. */
const LABELS = {
  renderDistance: 'Görüş mesafesi',
  simulationDistance: 'Simülasyon mesafesi',
  graphicsMode: 'Grafik modu',
  graphicsPreset: 'Grafik ön ayarı',
  particles: 'Parçacıklar',
  ao: 'Yumuşak ışık',
  renderClouds: 'Bulutlar',
  cloudsStatus: 'Bulutlar',
  entityDistanceScaling: 'Varlık mesafesi',
  entityShadows: 'Varlık gölgeleri',
  mipmapLevels: 'Mipmap',
  enableVsync: 'VSync',
  bobView: 'Kamera sallanması',
  biomeBlendRadius: 'Biyom geçişi',
  prioritizeChunkUpdates: 'Yığın güncelleme önceliği',
  cutoutLeaves: 'Yaprak kesimi',
  chunkSectionFadeInTime: 'Yığın belirme süresi',
  vignette: 'Vinyet',
  maxAnisotropyBit: 'Anizotropik filtre',
  textureFiltering: 'Doku filtreleme',
  maxFps: 'FPS sınırı',
  cloudRange: 'Bulut menzili',
};

const GRAPHICS_MODES = ['Hızlı', 'Güzel', 'Muhteşem'];
const PARTICLE_MODES = ['Tümü', 'Azaltılmış', 'Minimum'];

function describe(key, raw) {
  if (raw === undefined) return '—';
  const parsed = parseValue(raw);
  switch (key) {
    case 'graphicsMode':
      return parsed.type === 'num' ? GRAPHICS_MODES[parsed.value] || raw : raw;
    case 'particles':
      return parsed.type === 'num' ? PARTICLE_MODES[parsed.value] || raw : raw;
    case 'renderClouds':
      if (raw === 'true') return 'Güzel';
      if (raw === 'fast') return 'Hızlı';
      if (raw === 'false') return 'Kapalı';
      return raw;
    case 'cloudsStatus':
      return { FANCY: 'Güzel', FAST: 'Hızlı', OFF: 'Kapalı' }[String(raw).toUpperCase()] || raw;
    case 'maxFps':
      return parsed.type === 'num' && parsed.value === 0 ? 'Sınırsız' : raw;
    case 'enableVsync':
    case 'ao':
    case 'entityShadows':
    case 'bobView':
    case 'cutoutLeaves':
    case 'vignette':
      return parsed.type === 'bool' ? (parsed.value ? 'Açık' : 'Kapalı') : raw;
    default:
      return raw;
  }
}

/** Keys the UI shows as a quick summary of the current video settings. */
const SUMMARY_KEYS = [
  'renderDistance',
  'simulationDistance',
  'graphicsMode',
  'graphicsPreset',
  'particles',
  'ao',
  'renderClouds',
  'cloudsStatus',
  'entityDistanceScaling',
  'entityShadows',
  'mipmapLevels',
  'enableVsync',
  'maxFps',
];

function summarize(text) {
  const doc = parseOptions(text);
  const rows = [];
  const seen = new Set();
  for (const key of SUMMARY_KEYS) {
    if (seen.has(key)) continue;
    const raw = doc.get(key);
    if (raw === undefined) continue;
    seen.add(key);
    rows.push({ key, label: LABELS[key] || key, raw, display: describe(key, raw) });
  }
  return rows;
}

function computeFpsCap(mode, { refreshRate = 0, version = null, custom = 0, customFps = 0 } = {}) {
  switch (mode) {
    case 'keep':
      return null;
    case 'unlimited':
      // Older versions store "unlimited" as 0; newer ones clamp to the slider maximum.
      return version && !versionAtLeast(version, '1.21.2') ? 0 : 260;
    case 'custom':
      return clamp(Math.round(Number(customFps || custom) || 0), 10, 260);
    case 'refresh':
    default: {
      const hz = Number(refreshRate) > 0 ? Number(refreshRate) : 0;
      if (!hz) return null;
      return clamp(Math.round((hz * 1.1) / 10) * 10, 30, 260);
    }
  }
}

function resolveClouds(doc, mode) {
  if (doc.has('renderClouds')) {
    const current = parseValue(doc.get('renderClouds'));
    if (current.type === 'bool') {
      return { key: 'renderClouds', value: mode === 'fancy' ? 'true' : 'false' };
    }
    if (current.type === 'str') {
      if (mode === 'off') return { key: 'renderClouds', value: 'false' };
      if (mode === 'fast') return { key: 'renderClouds', value: 'fast' };
      return { key: 'renderClouds', value: 'true' };
    }
    return { key: 'renderClouds', skip: 'tür uyuşmazlığı' };
  }
  if (doc.has('cloudsStatus')) {
    const current = parseValue(doc.get('cloudsStatus'));
    if (current.type !== 'str') return { key: 'cloudsStatus', skip: 'tür uyuşmazlığı' };
    const value = mode === 'off' ? 'OFF' : mode === 'fast' ? 'FAST' : 'FANCY';
    return { key: 'cloudsStatus', value };
  }
  return { key: 'clouds', skip: 'bu sürümde yok' };
}

const NUMBER_SPECS = {
  renderDistance: { min: 2, max: 32 },
  simulationDistance: { min: 5, max: 32 },
  graphicsMode: { min: 0, max: 2 },
  particles: { min: 0, max: 2 },
  entityDistanceScaling: { min: 0.5, max: 5 },
  mipmapLevels: { min: 0, max: 4 },
  biomeBlendRadius: { min: 0, max: 7 },
  prioritizeChunkUpdates: { min: 0, max: 2 },
  chunkSectionFadeInTime: { min: 0, max: 2 },
  maxAnisotropyBit: { min: 1, max: 3 },
  textureFiltering: { min: 0, max: 2 },
};

const BOOLEAN_KEYS = ['ao', 'entityShadows', 'enableVsync', 'bobView', 'cutoutLeaves', 'vignette'];
const STRING_KEYS = { graphicsPreset: ['fast', 'fancy', 'fabulous', 'custom'] };

/**
 * Applies a preset to the given options.txt content.
 *
 * @param {string} text current file content
 * @param {string} presetId one of PRESETS
 * @param {object} opts { version, refreshRate, fpsCap: 'keep'|'refresh'|'unlimited'|'custom', customFps }
 * @returns {{ text: string, changes: Array, skipped: Array }}
 */
function applyPreset(text, presetId, opts = {}) {
  const preset = PRESETS[presetId];
  if (!preset) throw new Error(`Bilinmeyen ön ayar: ${presetId}`);

  const doc = parseOptions(text);
  const values = preset.values;
  const changes = [];
  const skipped = [];

  const record = (key, nextRaw) => {
    const before = doc.get(key);
    if (before === nextRaw) return;
    doc.set(key, nextRaw);
    changes.push({ key, label: LABELS[key] || key, from: before, to: nextRaw, fromDisplay: describe(key, before), toDisplay: describe(key, nextRaw) });
  };

  // Render distance first: simulation distance and cloud range depend on it.
  let renderDistance = null;
  if (values.renderDistance !== undefined && doc.has('renderDistance')) {
    const current = parseValue(doc.get('renderDistance'));
    if (current.type === 'num') {
      renderDistance = clamp(values.renderDistance, NUMBER_SPECS.renderDistance.min, NUMBER_SPECS.renderDistance.max);
      record('renderDistance', formatValue(renderDistance));
    } else {
      skipped.push({ key: 'renderDistance', reason: 'tür uyuşmazlığı' });
    }
  }

  for (const [key, spec] of Object.entries(NUMBER_SPECS)) {
    if (key === 'renderDistance' || values[key] === undefined || !doc.has(key)) continue;
    const current = parseValue(doc.get(key));
    if (current.type !== 'num') {
      skipped.push({ key, reason: 'tür uyuşmazlığı' });
      continue;
    }
    let next = clamp(values[key], spec.min, spec.max);
    if (key === 'simulationDistance' && renderDistance !== null) {
      next = Math.max(spec.min, Math.min(next, renderDistance));
    }
    record(key, formatValue(next));
  }

  if (values.clouds !== undefined) {
    const resolved = resolveClouds(doc, values.clouds);
    if (resolved.skip) skipped.push({ key: resolved.key, reason: resolved.skip });
    else record(resolved.key, resolved.value);
  }

  for (const key of BOOLEAN_KEYS) {
    if (values[key] === undefined || !doc.has(key)) continue;
    const current = parseValue(doc.get(key));
    if (current.type !== 'bool') {
      skipped.push({ key, reason: 'tür uyuşmazlığı' });
      continue;
    }
    record(key, formatValue(values[key]));
  }

  for (const [key, allowed] of Object.entries(STRING_KEYS)) {
    if (values[key] === undefined || !doc.has(key)) continue;
    const current = parseValue(doc.get(key));
    if (current.type !== 'str' || !allowed.includes(values[key])) {
      skipped.push({ key, reason: 'tür uyuşmazlığı' });
      continue;
    }
    record(key, values[key]);
  }

  if (doc.has('cloudRange') && renderDistance !== null) {
    const current = parseValue(doc.get('cloudRange'));
    if (current.type === 'num') {
      record('cloudRange', formatValue(clamp(renderDistance, 2, 128)));
    }
  }

  // Frame rate cap is independent from the quality preset.
  const cap = computeFpsCap(opts.fpsCap || 'keep', opts);
  if (cap !== null && doc.has('maxFps')) {
    const current = parseValue(doc.get('maxFps'));
    if (current.type === 'num') {
      record('maxFps', formatValue(cap));
    } else {
      skipped.push({ key: 'maxFps', reason: 'tür uyuşmazlığı' });
    }
  } else if (cap !== null && !doc.has('maxFps')) {
    skipped.push({ key: 'maxFps', reason: 'bu sürümde yok' });
  }

  return { text: serializeOptions(doc), changes, skipped };
}

module.exports = {
  parseOptions,
  serializeOptions,
  parseValue,
  formatValue,
  applyPreset,
  summarize,
  computeFpsCap,
  describe,
  PRESETS,
  LABELS,
  SUMMARY_KEYS,
};
