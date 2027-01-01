'use strict';

const path = require('path');
const fsx = require('../../util/fsx');
const ini = require('../../util/ini');
const { AppError } = require('../../util/errors');
const { clamp } = require('../../util/text');
const launchers = require('./launchers');
const options = require('./options');
const jvm = require('./jvm');
const mods = require('./mods');
const { findMinecraftProcess } = require('../../optimizer/processUtil');

const LOADER_LABELS = {
  fabric: 'Fabric',
  forge: 'Forge',
  neoforge: 'NeoForge',
  quilt: 'Quilt',
  optifine: 'OptiFine',
  liteloader: 'LiteLoader',
  vanilla: 'Vanilya',
  unknown: 'Bilinmiyor',
};

const JVM_FORMAT_LABELS = {
  official: 'Mojang Launcher',
  modrinth: 'Modrinth App',
  prism: 'Prism / MultiMC',
  curseforge: 'CurseForge',
  atlauncher: 'ATLauncher',
  gdlauncher: 'GDLauncher',
};

/** Lunar Client keys that are safe to change (numbers, booleans and one enum). */
const LUNAR_KEYS = {
  renderDistance: { type: 'num', min: 2, max: 32, get: (v) => v.renderDistance },
  simulationDistance: { type: 'num', min: 5, max: 32, get: (v) => v.simulationDistance },
  maxFps: { type: 'num', min: 0, max: 1000, get: (v, ctx) => ctx.fpsCap },
  particles: { type: 'particles', get: (v) => v.particles },
  shaders: { type: 'bool', get: (v, ctx) => (ctx.presetId === 'maxFps' ? false : undefined) },
  entityShadows: { type: 'bool', get: (v) => v.entityShadows },
  mipmapLevels: { type: 'num', min: 0, max: 4, get: (v) => v.mipmapLevels },
  vsync: { type: 'bool', get: (v) => v.enableVsync },
  bobbing: { type: 'bool', get: (v) => v.bobView },
  chunkAnimator: { type: 'bool', get: (v, ctx) => (ctx.presetId === 'maxFps' ? false : undefined) },
};

function matchCase(template, value) {
  const t = String(template);
  if (t === t.toUpperCase()) return value.toUpperCase();
  if (t === t.toLowerCase()) return value.toLowerCase();
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}

/** Applies preset values to a Lunar Client settings.json tree. Only existing keys are touched. */
function applyLunarSettings(json, presetId, fpsCap) {
  const preset = options.PRESETS[presetId];
  if (!preset || !json || typeof json !== 'object') return { changes: [] };
  const ctx = { presetId, fpsCap };
  const changes = [];

  const visit = (node, trail) => {
    if (!node || typeof node !== 'object') return;
    for (const [key, spec] of Object.entries(LUNAR_KEYS)) {
      if (!(key in node)) continue;
      const current = node[key];
      const desired = spec.get(preset.values, ctx);
      if (desired === undefined) continue;
      let next;
      if (spec.type === 'num') {
        if (typeof current !== 'number') continue;
        next = clamp(desired, spec.min, spec.max);
      } else if (spec.type === 'bool') {
        if (typeof current !== 'boolean') continue;
        next = Boolean(desired);
      } else if (spec.type === 'particles') {
        const names = ['ALL', 'DECREASED', 'MINIMAL'];
        if (typeof current === 'number') {
          next = desired;
        } else if (typeof current === 'string') {
          const index = names.findIndex((n) => n.toLowerCase() === current.toLowerCase());
          if (index < 0) continue;
          next = matchCase(current, names[desired]);
        } else {
          continue;
        }
      }
      if (next !== undefined && next !== current) {
        node[key] = next;
        changes.push({ key: `${trail}${key}`, from: current, to: next });
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (value && typeof value === 'object') visit(value, `${trail}${key}.`);
    }
  };

  visit(json, '');
  return { changes };
}

/**
 * Reads a launcher JSON file, remembering its original encoding (UTF-8 BOM)
 * so that writing it back does not change how the launcher sees the file.
 */
async function readJsonForWrite(file, message) {
  const { text, encoding } = await fsx.readTextAuto(file);
  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new AppError(message || 'Profil dosyası okunamadı (bozuk JSON).');
  }
  if (!data || typeof data !== 'object') throw new AppError(message || 'Profil dosyası okunamadı.');
  return { data, encoding };
}

async function writeJvmConfig(instance, { ramMb, gc }) {
  const { format, configPath, profileKey } = instance.jvm;
  const existingArgs = instance.jvm.current.args || '';

  switch (format) {
    case 'official': {
      const { text: raw, encoding } = await fsx.readTextAuto(configPath);
      let data;
      try {
        data = JSON.parse(raw.replace(/^\uFEFF/, ''));
      } catch {
        throw new AppError('Launcher profil dosyası okunamadı (bozuk JSON).');
      }
      const profile = data && data.profiles && data.profiles[profileKey];
      if (!profile) throw new AppError('Launcher profil kaydı bulunamadı.');
      const before = typeof profile.javaArgs === 'string' ? profile.javaArgs : '';
      const { text } = jvm.mergeArgsString(before, { ramMb, gc });
      profile.javaArgs = text;
      await fsx.writeTextAtomic(configPath, `${JSON.stringify(data, null, 2)}\n`, encoding);
      return { before, after: text };
    }
    case 'modrinth': {
      const { data, encoding } = await readJsonForWrite(configPath, 'Modrinth profil dosyası okunamadı.');
      const before = Array.isArray(data.java && data.java.extra_arguments) ? data.java.extra_arguments.join(' ') : '';
      const merged = jvm.mergeArgs(before, { ramMb: null, gc });
      data.java = { ...(data.java || {}), extra_arguments: merged };
      data.memory = { ...(data.memory || {}), minimum: ramMb, maximum: ramMb };
      await fsx.writeTextAtomic(configPath, `${JSON.stringify(data, null, 2)}\n`, encoding);
      return { before, after: merged.join(' ') };
    }
    case 'prism': {
      const { text, encoding } = await fsx.readTextAuto(configPath);
      const doc = ini.parseIni(text);
      const hasJvmArgs = ini.getValue(doc, 'General', 'JvmArgs') !== null;
      const hasJavaArgs = ini.getValue(doc, 'General', 'JavaArgs') !== null;
      const key = hasJavaArgs && !hasJvmArgs ? 'JavaArgs' : 'JvmArgs';
      const before = ini.getValue(doc, 'General', key) || '';
      const merged = jvm.mergeArgs(before, { ramMb: null, gc });
      ini.setValue(doc, 'General', 'OverrideMemory', 'true');
      ini.setValue(doc, 'General', 'MinMemAlloc', String(ramMb));
      ini.setValue(doc, 'General', 'MaxMemAlloc', String(ramMb));
      ini.setValue(doc, 'General', 'OverrideJavaArgs', 'true');
      ini.setValue(doc, 'General', key, merged.join(' '), { force: true });
      await fsx.writeTextAtomic(configPath, ini.serializeIni(doc, ini.detectNewline(text)), encoding);
      return { before, after: merged.join(' ') };
    }
    case 'curseforge': {
      const { data, encoding } = await readJsonForWrite(configPath, 'CurseForge profil dosyası okunamadı.');
      const before = typeof data.javaArgsOverride === 'string' ? data.javaArgsOverride : '';
      const merged = jvm.mergeArgs(before, { ramMb: null, gc });
      data.javaArgsOverride = merged.join(' ');
      data.allocatedMemory = ramMb;
      data.isMemoryOverride = true;
      await fsx.writeTextAtomic(configPath, `${JSON.stringify(data, null, 2)}\n`, encoding);
      return { before, after: merged.join(' ') };
    }
    case 'atlauncher': {
      const { data, encoding } = await readJsonForWrite(configPath, 'ATLauncher profil dosyası okunamadı.');
      data.launcher = data.launcher || {};
      const before = typeof data.launcher.javaArguments === 'string' ? data.launcher.javaArguments : '';
      const merged = jvm.mergeArgs(before, { ramMb: null, gc });
      data.launcher.javaArguments = merged.join(' ');
      data.launcher.maximumMemory = ramMb;
      if ('minimumMemory' in data.launcher) data.launcher.minimumMemory = ramMb;
      await fsx.writeTextAtomic(configPath, `${JSON.stringify(data, null, 2)}\n`, encoding);
      return { before, after: merged.join(' ') };
    }
    case 'gdlauncher': {
      const { data, encoding } = await readJsonForWrite(configPath, 'GDLauncher profil dosyası okunamadı.');
      const before = Array.isArray(data.javaArgs) ? data.javaArgs.join(' ') : typeof data.javaArgs === 'string' ? data.javaArgs : '';
      const merged = jvm.mergeArgs(before, { ramMb: null, gc });
      data.javaArgs = merged;
      if (data.memory && typeof data.memory === 'object') {
        data.memory.max = ramMb;
        if ('min' in data.memory) data.memory.min = ramMb;
      }
      await fsx.writeTextAtomic(configPath, `${JSON.stringify(data, null, 2)}\n`, encoding);
      return { before, after: merged.join(' ') };
    }
    default:
      throw new AppError('Bu launcher için JVM ayarları otomatik düzenlenemiyor.');
  }
}

class MinecraftService {
  constructor({ platform, backup, logger }) {
    this.platform = platform;
    this.backup = backup;
    this.logger = logger;
    this.state = null;
  }

  async scan() {
    const paths = this.platform.paths();
    const { launchers: launcherStates, instances } = await launchers.scanAll(paths, { logger: this.logger });
    const procs = await this.platform.processes.list();
    const names = new Set(procs.map((p) => String(p.name).toLowerCase()));
    const running = Boolean(await findMinecraftProcess(this.platform, procs));
    const launcherRunning = {};
    for (const launcher of launcherStates) {
      launcherRunning[launcher.id] = Boolean(launcher.process && names.has(launcher.process.toLowerCase()));
    }
    this.state = { instances, launchers: launcherStates, running, launcherRunning, scannedAt: Date.now() };
    if (this.logger) {
      this.logger.info(`Minecraft taraması: ${instances.length} profil bulundu (${launcherStates.filter((l) => l.found).length} launcher).`);
    }
    return this.serialize();
  }

  require(id) {
    if (!this.state) throw new AppError('Önce tarama yapılmalı.');
    const inst = this.state.instances.find((i) => i.id === id);
    if (!inst) throw new AppError('Profil bulunamadı. Listeyi yenileyin.');
    return inst;
  }

  serializeInstance(inst) {
    const ramMb = inst.jvm.current.ramMb;
    return {
      id: inst.id,
      launcherId: inst.launcherId,
      launcherName: inst.launcherName,
      name: inst.name,
      gameDir: inst.gameDir,
      optionsPath: inst.optionsPath,
      modsDir: inst.modsDir,
      modCount: inst.modCount,
      gameVersion: inst.gameVersion,
      loader: inst.loader,
      loaderLabel: LOADER_LABELS[inst.loader] || inst.loader,
      loaderVersion: inst.loaderVersion,
      hasOptions: Boolean(inst.optionsPath),
      hasLunarSettings: Boolean(inst.lunarSettingsPath),
      jvm: {
        editable: Boolean(inst.jvm.editable && inst.jvm.configPath),
        format: inst.jvm.format,
        formatLabel: inst.jvm.format ? JVM_FORMAT_LABELS[inst.jvm.format] || inst.jvm.format : null,
        ramMb: ramMb || null,
        ramLabel: ramMb ? jvm.formatRam(ramMb) : 'Belirtilmemiş',
        args: inst.jvm.current.args || '',
      },
      running: this.state.running,
      launcherRunning: Boolean(this.state.launcherRunning[inst.launcherId]),
    };
  }

  serialize() {
    const s = this.state;
    return {
      scannedAt: s.scannedAt,
      running: s.running,
      launchers: s.launchers.map((l) => ({
        id: l.id,
        name: l.name,
        root: l.root,
        found: l.found,
        count: l.count,
        running: Boolean(s.launcherRunning[l.id]),
      })),
      instances: s.instances.map((i) => this.serializeInstance(i)),
    };
  }

  async isGameRunning() {
    return Boolean(await findMinecraftProcess(this.platform));
  }

  async detail(id) {
    const inst = this.require(id);
    const out = this.serializeInstance(inst);
    out.summary = [];
    if (inst.optionsPath) {
      try {
        const { text } = await fsx.readTextAuto(inst.optionsPath);
        out.summary = options.summarize(text);
      } catch (err) {
        if (this.logger) this.logger.warn(`${inst.name} ayar dosyası okunamadı: ${err.message}`);
      }
    }
    out.recommendation = jvm.recommendRam(this.platform.getMemoryTotal(), inst.modCount);
    out.presets = Object.values(options.PRESETS).map((p) => ({ id: p.id, label: p.label, description: p.description }));
    out.mods = await this.modPlan(id);
    out.backups = await this.listBackups(id);
    out.fpsCapOptions = [
      { id: 'keep', label: 'Dokunma' },
      { id: 'refresh', label: 'Ekran yenileme hızı + %10' },
      { id: 'unlimited', label: 'Sınırsız' },
      { id: 'custom', label: 'Özel değer' },
    ];
    out.refreshRate = await this.platform.getRefreshRate();
    return out;
  }

  async applyPreset(id, presetId, opts = {}) {
    const inst = this.require(id);
    if (!options.PRESETS[presetId]) throw new AppError('Bilinmeyen ön ayar.');
    if (opts.fpsCap === 'custom') {
      const customFps = Number(opts.customFps);
      if (!Number.isFinite(customFps) || customFps < 10 || customFps > 260) {
        throw new AppError('Özel FPS değeri 10 ile 260 arasında olmalı.');
      }
    }
    if (!inst.optionsPath && !inst.lunarSettingsPath) {
      throw new AppError('Bu profil için ayar dosyası bulunamadı. Oyunu en az bir kez başlatıp tekrar deneyin.');
    }
    if (await this.isGameRunning()) {
      throw new AppError('Minecraft çalışıyor. Değişikliklerin kaybolmaması için önce oyunu kapatın.');
    }
    if (inst.lunarSettingsPath && this.state.launcherRunning[inst.launcherId]) {
      throw new AppError('Lunar Client çalışıyor. Önce kapatın.');
    }

    const refreshRate = opts.refreshRate || (await this.platform.getRefreshRate());
    const applyOpts = {
      version: inst.gameVersion,
      refreshRate,
      fpsCap: opts.fpsCap || 'refresh',
      customFps: opts.customFps,
    };
    const result = { ok: true, presetId, changes: [], skipped: [], backups: [], lunarChanges: [] };

    if (inst.optionsPath) {
      const { text, encoding } = await fsx.readTextAuto(inst.optionsPath);
      const applied = options.applyPreset(text, presetId, applyOpts);
      if (applied.changes.length) {
        const backup = await this.backup.create(inst.optionsPath, { tag: `on-ayar-${presetId}` });
        await fsx.writeTextAtomic(inst.optionsPath, applied.text, encoding);
        result.changes = applied.changes;
        result.backups.push(backup ? backup.id : null);
      }
      result.skipped = applied.skipped;
    }

    if (inst.lunarSettingsPath) {
      try {
        const data = await fsx.readJson(inst.lunarSettingsPath);
        const fpsCap = options.computeFpsCap(applyOpts.fpsCap, applyOpts);
        const lunar = applyLunarSettings(data, presetId, fpsCap);
        if (lunar.changes.length) {
          const backup = await this.backup.create(inst.lunarSettingsPath, { tag: `lunar-${presetId}` });
          await fsx.writeJsonAtomic(inst.lunarSettingsPath, data);
          result.lunarChanges = lunar.changes;
          result.backups.push(backup ? backup.id : null);
        }
      } catch (err) {
        result.skipped.push({ key: 'lunar', reason: err.message });
      }
    }

    if (this.logger) {
      const total = result.changes.length + result.lunarChanges.length;
      this.logger.success(`${inst.name}: ${options.PRESETS[presetId].label} ön ayarı uygulandı (${total} ayar).`);
    }
    return result;
  }

  async applyJvm(id, { ramMb, gc = true }) {
    const inst = this.require(id);
    if (!inst.jvm.editable || !inst.jvm.configPath) {
      throw new AppError('Bu launcher için JVM ayarları otomatik düzenlenemiyor.');
    }
    if (this.state.launcherRunning[inst.launcherId]) {
      throw new AppError(`${inst.launcherName} çalışıyor. Değişikliklerin kaybolmaması için önce launcher'ı kapatın.`);
    }
    const ram = clamp(Math.round(Number(ramMb) || 0), 1024, 32768);
    if (!ram) throw new AppError('Geçerli bir bellek değeri girin.');

    const backup = await this.backup.create(inst.jvm.configPath, { tag: 'jvm' });
    const written = await writeJvmConfig(inst, { ramMb: ram, gc: Boolean(gc) });
    inst.jvm.current = { ramMb: ram, args: written.after };
    if (this.logger) this.logger.success(`${inst.name}: JVM ayarları güncellendi (${jvm.formatRam(ram)}).`);
    return { ok: true, ramMb: ram, backupId: backup ? backup.id : null, ...written };
  }

  async modPlan(id) {
    const inst = this.require(id);
    const loaders = mods.loadersFor(inst.loader);
    if (!loaders.length) {
      return {
        available: false,
        reason: inst.loader === 'vanilla' ? 'Bu profil vanilya. Performans modları için Fabric veya Forge gerekir.' : 'Bu profil için uygun bir mod yükleyici bulunamadı.',
        mods: [],
      };
    }
    if (!inst.gameVersion) {
      return { available: false, reason: 'Oyun sürümü belirlenemediği için uyumlu modlar listelenemiyor.', mods: [] };
    }
    const files = inst.modsDir ? (await fsx.listDir(inst.modsDir)).filter((e) => e.isFile()).map((e) => e.name) : [];
    const list = mods.applicableMods({ loader: inst.loader, gameVersion: inst.gameVersion });
    const installed = mods.detectInstalled(list.map((m) => m.slug), files);
    const optifine = mods.hasOptiFine(files) || inst.loader === 'optifine';
    return {
      available: true,
      reason: null,
      mods: list.map((m) => {
        const blocked = optifine && m.conflicts.includes('optifine');
        return {
          ...m,
          installed: installed.has(m.slug),
          blocked,
          blockedReason: blocked ? 'OptiFine ile uyumsuz.' : null,
          selected: m.core && !installed.has(m.slug) && !blocked,
        };
      }),
    };
  }

  async installMods(id, slugs) {
    const inst = this.require(id);
    const plan = await this.modPlan(id);
    if (!plan.available) throw new AppError(plan.reason);
    if (await this.isGameRunning()) throw new AppError('Minecraft çalışıyor. Önce oyunu kapatın.');
    if (this.state.launcherRunning[inst.launcherId]) {
      throw new AppError(`${inst.launcherName} çalışıyor. Modpack güncellemesi yeni dosyaları silebilir; önce launcher'ı kapatın.`);
    }
    const selected = (Array.isArray(slugs) ? slugs : []).filter((s) => typeof s === 'string' && mods.getMod(s));
    if (!selected.length) throw new AppError('Kurulacak mod seçilmedi.');

    const modsDir = inst.modsDir || path.join(inst.gameDir, 'mods');
    const files = inst.modsDir ? (await fsx.listDir(inst.modsDir)).filter((e) => e.isFile()).map((e) => e.name) : [];
    const results = await mods.installMods(
      { modsDir, gameVersion: inst.gameVersion, loader: inst.loader, slugs: selected, existingFiles: files },
      { logger: this.logger }
    );
    const ok = results.every((r) => r.status === 'installed' || r.status === 'skipped');
    return { ok, results, modsDir };
  }

  backupTargets(inst) {
    const targets = [];
    if (inst.optionsPath) targets.push({ file: inst.optionsPath, label: 'Oyun ayarları (options.txt)' });
    if (inst.lunarSettingsPath) targets.push({ file: inst.lunarSettingsPath, label: 'Lunar Client ayarları' });
    if (inst.jvm.configPath) targets.push({ file: inst.jvm.configPath, label: 'Launcher profili' });
    return targets;
  }

  async listBackups(id) {
    const inst = this.require(id);
    const out = [];
    for (const target of this.backupTargets(inst)) {
      const list = await this.backup.list(target.file);
      for (const item of list) out.push({ ...item, label: target.label });
    }
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out;
  }

  async restore(id, backupId) {
    const inst = this.require(id);
    if (await this.isGameRunning()) throw new AppError('Minecraft çalışıyor. Önce oyunu kapatın.');
    if (this.state.launcherRunning[inst.launcherId]) {
      throw new AppError(`${inst.launcherName} çalışıyor. Önce launcher'ı kapatın.`);
    }
    for (const target of this.backupTargets(inst)) {
      const list = await this.backup.list(target.file);
      if (list.some((b) => b.id === backupId)) {
        await this.backup.restore(target.file, backupId);
        return { ok: true, file: target.file, label: target.label };
      }
    }
    throw new AppError('Yedek bulunamadı.');
  }
}

module.exports = {
  MinecraftService,
  applyLunarSettings,
  writeJvmConfig,
  LOADER_LABELS,
  JVM_FORMAT_LABELS,
  LUNAR_KEYS,
};
