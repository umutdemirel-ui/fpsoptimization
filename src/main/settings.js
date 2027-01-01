'use strict';

const fsx = require('./util/fsx');

const DEFAULTS = {
  auto: {
    enabled: false,
    powerPlan: true,
    priority: 'high',
    notificationsOff: true,
    killBackground: true,
    backgroundApps: ['OneDrive.exe', 'Dropbox.exe', 'GoogleUpdate.exe', 'EpicGamesLauncher.exe'],
    pollMs: 2000,
    customGames: [],
  },
  general: {
    startWithWindows: false,
    minimizeToTray: true,
    restorePoint: true,
  },
  minecraft: {
    fpsCap: 'refresh',
    customFps: 144,
    lastPreset: 'maxFps',
    gcFlags: true,
  },
  ui: {
    lastPage: 'panel',
  },
};

const PRIORITIES = ['off', 'normal', 'aboveNormal', 'high'];
const FPS_CAPS = ['keep', 'refresh', 'unlimited', 'custom'];
const PRESET_IDS = ['maxFps', 'balanced', 'quality'];

function isExeName(value) {
  return typeof value === 'string' && /^[^\s\\/:*?"<>|]+\.exe$/i.test(value);
}

function sanitize(key, value) {
  const base = DEFAULTS[key] || {};
  const out = { ...base, ...(value && typeof value === 'object' ? value : {}) };

  if (key === 'auto') {
    out.enabled = Boolean(out.enabled);
    out.powerPlan = Boolean(out.powerPlan);
    out.notificationsOff = Boolean(out.notificationsOff);
    out.killBackground = Boolean(out.killBackground);
    out.priority = PRIORITIES.includes(out.priority) ? out.priority : base.priority;
    out.pollMs = Math.min(10000, Math.max(1000, Number(out.pollMs) || base.pollMs));
    out.backgroundApps = Array.isArray(out.backgroundApps) ? [...new Set(out.backgroundApps.filter(isExeName))].slice(0, 40) : base.backgroundApps;
    out.customGames = Array.isArray(out.customGames)
      ? out.customGames
          .filter((g) => g && typeof g === 'object' && typeof g.name === 'string' && Array.isArray(g.processes))
          .map((g) => ({ name: g.name.slice(0, 60), processes: g.processes.filter(isExeName).slice(0, 5) }))
          .filter((g) => g.name.trim() && g.processes.length)
          .slice(0, 30)
      : [];
  } else if (key === 'general') {
    out.startWithWindows = Boolean(out.startWithWindows);
    out.minimizeToTray = Boolean(out.minimizeToTray);
    out.restorePoint = Boolean(out.restorePoint);
  } else if (key === 'minecraft') {
    out.fpsCap = FPS_CAPS.includes(out.fpsCap) ? out.fpsCap : base.fpsCap;
    out.customFps = Math.min(260, Math.max(10, Math.round(Number(out.customFps) || base.customFps)));
    out.lastPreset = PRESET_IDS.includes(out.lastPreset) ? out.lastPreset : base.lastPreset;
    out.gcFlags = Boolean(out.gcFlags);
  } else if (key === 'ui') {
    out.lastPage = typeof out.lastPage === 'string' ? out.lastPage.slice(0, 30) : base.lastPage;
  }
  return out;
}

class Settings {
  constructor({ file, logger } = {}) {
    this.file = file;
    this.logger = logger;
    this.data = null;
  }

  async load() {
    let loaded = null;
    try {
      loaded = await fsx.readJson(this.file);
    } catch (err) {
      if (this.logger) this.logger.warn(`Ayarlar okunamadı, varsayılanlar kullanılıyor: ${err.message}`);
    }
    this.data = {};
    for (const key of Object.keys(DEFAULTS)) {
      this.data[key] = sanitize(key, loaded ? loaded[key] : null);
    }
    return this.data;
  }

  async ensure() {
    if (!this.data) await this.load();
  }

  /**
   * Returns a copy of the requested group.
   *
   * Callers used to receive the live object, so `settings.get('auto').x = 1`
   * silently changed the in-memory settings without ever writing the file -
   * the change looked applied until the next launch. A copy makes accidental
   * mutation harmless; persist changes with `set()`.
   */
  get(key) {
    const source = this.data ? this.data[key] : DEFAULTS[key];
    return source ? JSON.parse(JSON.stringify(source)) : source;
  }

  getAll() {
    if (!this.data) return JSON.parse(JSON.stringify(DEFAULTS));
    return JSON.parse(JSON.stringify(this.data));
  }

  async set(key, patch) {
    await this.ensure();
    if (!(key in DEFAULTS)) throw new Error(`Bilinmeyen ayar grubu: ${key}`);
    this.data[key] = sanitize(key, { ...this.data[key], ...(patch || {}) });
    await fsx.writeJsonAtomic(this.file, this.data);
    return this.data[key];
  }

  async save() {
    await fsx.writeJsonAtomic(this.file, this.data);
  }
}

module.exports = { Settings, DEFAULTS, PRIORITIES, FPS_CAPS, PRESET_IDS };
