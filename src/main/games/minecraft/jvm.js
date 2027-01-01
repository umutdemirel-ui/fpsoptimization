'use strict';

/**
 * JVM argument helpers for Minecraft clients.
 *
 * The flag set is a client-oriented subset of the well known G1GC tuning:
 * it shortens garbage collection pauses and stops the game from forcing
 * full collections. It does not raise FPS by itself; it reduces stutter.
 */

const CLIENT_GC_FLAGS = [
  '-XX:+UseG1GC',
  '-XX:+ParallelRefProcEnabled',
  '-XX:MaxGCPauseMillis=200',
  '-XX:+UnlockExperimentalVMOptions',
  '-XX:+DisableExplicitGC',
  '-XX:G1NewSizePercent=30',
  '-XX:G1MaxNewSizePercent=40',
  '-XX:G1HeapRegionSize=8M',
  '-XX:G1ReservePercent=20',
];

const MANAGED_PATTERNS = [
  /^-Xm[sx]\d/i,
  /^-XX:\+UseG1GC$/,
  /^-XX:\+ParallelRefProcEnabled$/,
  /^-XX:MaxGCPauseMillis=/,
  /^-XX:\+UnlockExperimentalVMOptions$/,
  /^-XX:\+DisableExplicitGC$/,
  /^-XX:G1NewSizePercent=/,
  /^-XX:G1MaxNewSizePercent=/,
  /^-XX:G1HeapRegionSize=/,
  /^-XX:G1ReservePercent=/,
];

function gcFlags(ramMb) {
  const flags = CLIENT_GC_FLAGS.slice();
  if (Number(ramMb) >= 12288) {
    const idx = flags.indexOf('-XX:G1HeapRegionSize=8M');
    if (idx >= 0) flags[idx] = '-XX:G1HeapRegionSize=16M';
  }
  return flags;
}

function memoryFlags(ramMb) {
  const mb = Math.max(512, Math.round(Number(ramMb) || 0));
  return [`-Xms${mb}M`, `-Xmx${mb}M`];
}

function buildArgs({ ramMb, gc = true, extra = [] } = {}) {
  const args = [];
  if (ramMb) args.push(...memoryFlags(ramMb));
  if (gc) args.push(...gcFlags(ramMb));
  args.push(...extra);
  return args;
}

/** Splits a JVM argument string, honouring double quoted segments. */
function tokenize(text) {
  const out = [];
  const source = String(text || '');
  let current = '';
  let quote = null;
  let has = false;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (has || current) out.push(current);
      current = '';
      has = false;
      continue;
    }
    current += ch;
  }
  if (has || current) out.push(current);
  return out;
}

function stripManaged(args) {
  return args.filter((arg) => !MANAGED_PATTERNS.some((re) => re.test(arg)));
}

function parseRamMb(args) {
  for (const arg of args) {
    const m = /^-Xmx(\d+)([MmGg]?)$/i.exec(arg);
    if (!m) continue;
    const value = Number(m[1]);
    const unit = (m[2] || 'm').toLowerCase();
    return unit === 'g' ? value * 1024 : value;
  }
  return null;
}

/**
 * Merges the managed flags into an existing argument list, keeping any
 * custom arguments the user added. Returns the new argument array.
 */
function mergeArgs(existing, { ramMb = null, gc = true } = {}) {
  const kept = stripManaged(Array.isArray(existing) ? existing : tokenize(existing));
  return [...(ramMb ? memoryFlags(ramMb) : []), ...(gc ? gcFlags(ramMb) : []), ...kept];
}

/** Same as mergeArgs but returns a single string and the kept custom args. */
function mergeArgsString(existing, options) {
  const merged = mergeArgs(existing, options);
  return { args: merged, text: merged.join(' ') };
}

function formatRam(mb) {
  const value = Number(mb) || 0;
  if (value >= 1024) {
    const gb = value / 1024;
    return `${Number.isInteger(gb) ? gb : gb.toFixed(1)} GB`;
  }
  return `${value} MB`;
}

/**
 * Suggests a heap size. More memory is not always better: very large heaps
 * make each collection pause longer, so the recommendation is capped and
 * always leaves room for the operating system and other programs.
 */
function recommendRam(totalBytes, modCount = 0) {
  const totalMb = Math.floor((Number(totalBytes) || 0) / (1024 * 1024));
  if (!totalMb) {
    return { ramMb: 4096, totalMb: 0, reason: 'Toplam bellek okunamadı; 4 GB varsayıldı.' };
  }
  const reserve = Math.max(4096, Math.round(totalMb * 0.3));
  const available = Math.max(2048, totalMb - reserve);
  const mods = Number(modCount) || 0;

  let want;
  let tier;
  if (mods === 0) {
    want = 3072;
    tier = 'vanilya';
  } else if (mods < 25) {
    want = 4096;
    tier = 'hafif modlu';
  } else if (mods < 100) {
    want = 6144;
    tier = 'orta modlu';
  } else {
    want = 8192;
    tier = 'ağır mod paketi';
  }

  const ramMb = Math.max(2048, Math.min(want, available, 16384));
  let reason = `${tier} profil için ${formatRam(want)} önerilir`;
  if (ramMb < want) {
    reason += `; sistemdeki boş alan nedeniyle ${formatRam(ramMb)} ile sınırlandı (toplam ${formatRam(totalMb)}).`;
  } else {
    reason += ` (toplam bellek ${formatRam(totalMb)}).`;
  }
  return { ramMb, totalMb, reason };
}

module.exports = {
  CLIENT_GC_FLAGS,
  MANAGED_PATTERNS,
  gcFlags,
  memoryFlags,
  buildArgs,
  tokenize,
  stripManaged,
  parseRamMb,
  mergeArgs,
  mergeArgsString,
  formatRam,
  recommendRam,
};
