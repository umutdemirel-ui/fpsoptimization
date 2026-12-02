'use strict';

const fsx = require('../util/fsx');
const ini = require('../util/ini');
const { AppError } = require('../util/errors');
const { joinPath } = require('../util/text');

/**
 * Valorant support.
 *
 * The optimizer only reads and edits the player's own graphics settings file
 * (the same values the in-game menu writes). It never touches the game
 * process memory, the Riot Client or the Vanguard anti-cheat.
 */

const GAME_PROCESSES = ['VALORANT-Win64-Shipping.exe', 'VALORANT.exe'];
const CONFIG_FILE = 'GameUserSettings.ini';

const LABELS = {
  'sg.ResolutionQuality': 'Çözünürlük ölçeği',
  'sg.ViewDistanceQuality': 'Görüş mesafesi',
  'sg.AntiAliasingQuality': 'Kenar yumuşatma',
  'sg.ShadowQuality': 'Gölgeler',
  'sg.PostProcessQuality': 'Post-process',
  'sg.TextureQuality': 'Doku kalitesi',
  'sg.EffectsQuality': 'Efekt kalitesi',
  'sg.FoliageQuality': 'Bitki örtüsü',
  'sg.ShadingQuality': 'Gölgelendirme',
  bUseVSync: 'VSync',
};

const QUALITY_NAMES = ['Çok düşük', 'Düşük', 'Orta', 'Yüksek'];

const PRESETS = {
  maxFps: {
    id: 'maxFps',
    label: 'Maksimum FPS',
    description: 'Oyun içi "Düşük" grafik kalitesine denk gelir. Gölgeler ve kenar yumuşatma kapanır; görüntü sade ama en akıcı haldedir.',
    values: {
      'sg.ViewDistanceQuality': 0,
      'sg.AntiAliasingQuality': 0,
      'sg.ShadowQuality': 0,
      'sg.PostProcessQuality': 0,
      'sg.TextureQuality': 0,
      'sg.EffectsQuality': 0,
      'sg.FoliageQuality': 0,
      'sg.ShadingQuality': 0,
      bUseVSync: 'False',
    },
  },
  balanced: {
    id: 'balanced',
    label: 'Dengeli',
    description: 'Dokuları orta seviyede tutar, diğer kalite ayarlarını düşürür. Görüntü ile FPS arasında denge arayanlar için.',
    values: {
      'sg.ViewDistanceQuality': 1,
      'sg.AntiAliasingQuality': 1,
      'sg.ShadowQuality': 1,
      'sg.PostProcessQuality': 1,
      'sg.TextureQuality': 2,
      'sg.EffectsQuality': 1,
      'sg.FoliageQuality': 1,
      'sg.ShadingQuality': 1,
      bUseVSync: 'False',
    },
  },
};

function findKeyLine(doc, key) {
  const lower = key.toLowerCase();
  return doc.lines.find((l) => l.type === 'kv' && l.key.toLowerCase() === lower) || null;
}

function describe(key, raw) {
  const value = String(raw).trim();
  if (key === 'sg.ResolutionQuality') {
    const n = Number(value);
    return Number.isFinite(n) ? `%${Math.round(n)}` : value;
  }
  if (key === 'bUseVSync') return value.toLowerCase() === 'true' ? 'Açık' : 'Kapalı';
  if (key.startsWith('sg.')) {
    const n = Number(value);
    return Number.isInteger(n) && QUALITY_NAMES[n] !== undefined ? QUALITY_NAMES[n] : value;
  }
  return value;
}

function readSettings(text) {
  const doc = ini.parseIni(text);
  const rows = [];
  for (const key of Object.keys(LABELS)) {
    const line = findKeyLine(doc, key);
    if (!line) continue;
    rows.push({ key, label: LABELS[key], raw: line.value.trim(), display: describe(key, line.value) });
  }
  return rows;
}

function applyPreset(text, presetId) {
  const preset = PRESETS[presetId];
  if (!preset) throw new AppError('Bilinmeyen ön ayar.');
  const doc = ini.parseIni(text);
  const changes = [];
  const skipped = [];
  for (const [key, value] of Object.entries(preset.values)) {
    const line = findKeyLine(doc, key);
    if (!line) {
      skipped.push({ key, label: LABELS[key] || key, reason: 'dosyada bulunamadı' });
      continue;
    }
    const before = line.value.trim();
    const next = String(value);
    if (before.toLowerCase() === next.toLowerCase()) continue;
    line.value = next;
    line.raw = `${line.key}=${next}`;
    changes.push({ key, label: LABELS[key] || key, from: before, to: next, fromDisplay: describe(key, before), toDisplay: describe(key, next) });
  }
  return { text: ini.serializeIni(doc, ini.detectNewline(text)), changes, skipped };
}

class ValorantService {
  constructor({ platform, backup, logger }) {
    this.platform = platform;
    this.backup = backup;
    this.logger = logger;
  }

  async isRunning() {
    const procs = await this.platform.processes.list();
    const names = new Set(procs.map((p) => String(p.name).toLowerCase()));
    return GAME_PROCESSES.some((n) => names.has(n.toLowerCase()));
  }

  async findConfig() {
    const paths = this.platform.paths();
    const root = joinPath(paths.localAppData, 'VALORANT', 'Saved', 'Config');
    const candidates = [];
    for (const dirName of await fsx.listDirs(root)) {
      const file = joinPath(root, dirName, 'Windows', CONFIG_FILE);
      const stat = await fsx.statSafe(file);
      if (stat && stat.isFile()) candidates.push({ file, mtime: stat.mtimeMs });
    }
    candidates.sort((a, b) => b.mtime - a.mtime);
    return candidates.length ? candidates[0].file : null;
  }

  async findInstallPath() {
    const paths = this.platform.paths();
    const meta = joinPath(paths.programData, 'Riot Games', 'Metadata', 'valorant.live', 'valorant.live.product_settings.yaml');
    if (await fsx.isFile(meta)) {
      try {
        const { text } = await fsx.readTextAuto(meta);
        const m = text.match(/product_install_full_path:\s*"?([^"\r\n]+)"?/);
        if (m) {
          const raw = m[1].trim();
          for (const dir of [raw, raw.replace(/\//g, '\\')]) {
            if (dir && (await fsx.isDir(dir))) return dir;
          }
        }
      } catch {
        /* fall through to common locations */
      }
    }
    for (const drive of ['C:', 'D:', 'E:']) {
      const dir = `${drive}\\Riot Games\\VALORANT`;
      if (await fsx.isDir(dir)) return dir;
    }
    return null;
  }

  async status() {
    const [configPath, installPath, running] = await Promise.all([this.findConfig(), this.findInstallPath(), this.isRunning()]);
    const out = {
      installed: Boolean(configPath || installPath),
      configPath,
      installPath,
      running,
      summary: [],
      presets: Object.values(PRESETS).map((p) => ({ id: p.id, label: p.label, description: p.description })),
      notes: [
        'Bu araç yalnızca sizin grafik ayar dosyanızı düzenler; oyun belleğine, Riot Client\'a veya Vanguard anti-cheat\'e dokunmaz.',
        'Riot Client ayarları bulutla eşitleyebilir ve dosyayı sonradan geri yazabilir. Değişiklik kaybolursa oyun içinden de aynı ayarları seçebilirsiniz.',
      ],
    };
    if (configPath) {
      try {
        const { text } = await fsx.readTextAuto(configPath);
        out.summary = readSettings(text);
      } catch (err) {
        if (this.logger) this.logger.warn(`Valorant ayar dosyası okunamadı: ${err.message}`);
      }
    }
    let exe = null;
    if (installPath) {
      const candidate = joinPath(installPath, 'Live', 'Binaries', 'Win64', 'VALORANT-Win64-Shipping.exe');
      if (await fsx.isFile(candidate)) exe = candidate;
    }
    out.gameExe = exe;
    this.last = out;
    return out;
  }

  async applyPreset(presetId) {
    if (!PRESETS[presetId]) throw new AppError('Bilinmeyen ön ayar.');
    const configPath = await this.findConfig();
    if (!configPath) {
      throw new AppError('Valorant ayar dosyası bulunamadı. Oyunu en az bir kez başlatıp tekrar deneyin.');
    }
    if (await this.isRunning()) {
      throw new AppError('Valorant çalışıyor. Değişikliklerin kaybolmaması için önce oyunu kapatın.');
    }
    const { text, encoding } = await fsx.readTextAuto(configPath);
    const applied = applyPreset(text, presetId);
    let backupId = null;
    if (applied.changes.length) {
      const backup = await this.backup.create(configPath, { tag: `valorant-${presetId}` });
      backupId = backup ? backup.id : null;
      await fsx.writeTextAtomic(configPath, applied.text, encoding);
      if (this.logger) this.logger.success(`Valorant: ${PRESETS[presetId].label} ön ayarı uygulandı (${applied.changes.length} ayar).`);
    } else if (this.logger) {
      this.logger.info('Valorant ayarları zaten seçilen ön ayarla aynı.');
    }
    return { ok: true, presetId, changes: applied.changes, skipped: applied.skipped, backupId, configPath };
  }

  async listBackups() {
    const configPath = await this.findConfig();
    if (!configPath) return [];
    return this.backup.list(configPath);
  }

  async restore(backupId) {
    const configPath = await this.findConfig();
    if (!configPath) throw new AppError('Valorant ayar dosyası bulunamadı.');
    if (await this.isRunning()) throw new AppError('Valorant çalışıyor. Önce oyunu kapatın.');
    return this.backup.restore(configPath, backupId);
  }
}

module.exports = {
  ValorantService,
  PRESETS,
  LABELS,
  GAME_PROCESSES,
  readSettings,
  applyPreset,
  describe,
};
