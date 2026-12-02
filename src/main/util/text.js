'use strict';

const path = require('path');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Returns a filesystem-safe name for use in backup folders and ids. */
function sanitizeName(value, fallback = 'item') {
  const cleaned = String(value == null ? '' : value)
    .normalize('NFKD')
    .replace(/[^\w.\-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
}

/** Short stable hash for a string, used to key backups by path. */
function shortHash(value) {
  let h = 2166136261;
  const s = String(value);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[i]}`;
}

/**
 * Compares Minecraft-style version strings ("1.20.1", "1.21.11", "26.3").
 * Returns -1, 0 or 1. Non numeric parts (e.g. "1.20.1-pre1") sort before the release.
 */
function compareVersions(a, b) {
  const parse = (v) => {
    const m = String(v || '').match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
    if (!m) return null;
    return { major: Number(m[1]), minor: Number(m[2] || 0), patch: Number(m[3] || 0), pre: !/^\d+(\.\d+){0,2}$/.test(String(v)) };
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
  if (pa.pre !== pb.pre) return pa.pre ? -1 : 1;
  return 0;
}

function versionAtLeast(version, min) {
  return compareVersions(version, min) >= 0;
}

function isWindowsPath(p) {
  return /^[a-zA-Z]:[\\/]/.test(String(p)) || /^\\\\/.test(String(p));
}

/** Lower-cased basename that works for both Windows and POSIX paths. */
function baseName(p) {
  const s = String(p || '');
  const idx = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
  return idx >= 0 ? s.slice(idx + 1) : s;
}

function dirName(p) {
  const s = String(p || '');
  const idx = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'));
  return idx >= 0 ? s.slice(0, idx) : '';
}

function joinPath(...parts) {
  const filtered = parts.filter((p) => p !== undefined && p !== null && p !== '');
  if (filtered.length && isWindowsPath(filtered[0])) {
    return path.win32.join(...filtered);
  }
  return path.join(...filtered);
}

function uniq(list) {
  return Array.from(new Set(list));
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function nowStamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

module.exports = {
  sleep,
  sanitizeName,
  shortHash,
  formatBytes,
  compareVersions,
  versionAtLeast,
  isWindowsPath,
  baseName,
  dirName,
  joinPath,
  uniq,
  clamp,
  nowStamp,
};
