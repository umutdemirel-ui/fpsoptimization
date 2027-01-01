'use strict';

const fsx = require('../../util/fsx');
const ini = require('../../util/ini');
const { joinPath, shortHash, compareVersions } = require('../../util/text');
const jvm = require('./jvm');

/**
 * Discovery of Minecraft installations and launcher profiles.
 *
 * Every launcher is described by its default root folder and a scanner that
 * turns the launcher's own files into a common instance shape. Unknown or
 * newer launcher layouts are handled defensively: when a setting cannot be
 * located, the instance is still listed and its options.txt can be tuned.
 */

const LAUNCHERS = [
  { id: 'official', name: 'Mojang Launcher', process: 'MinecraftLauncher.exe', root: (p) => joinPath(p.appData, '.minecraft') },
  { id: 'modrinth', name: 'Modrinth App', process: 'Modrinth App.exe', root: (p) => joinPath(p.appData, 'ModrinthApp', 'profiles') },
  { id: 'curseforge', name: 'CurseForge', process: 'CurseForge.exe', root: (p) => joinPath(p.userProfile, 'curseforge', 'minecraft', 'Instances') },
  { id: 'prism', name: 'Prism Launcher', process: 'prismlauncher.exe', root: (p) => joinPath(p.appData, 'PrismLauncher', 'instances') },
  { id: 'multimc', name: 'MultiMC', process: 'MultiMC.exe', root: (p) => joinPath(p.appData, 'MultiMC', 'instances') },
  { id: 'atlauncher', name: 'ATLauncher', process: 'ATLauncher.exe', root: (p) => joinPath(p.userProfile, 'ATLauncher', 'instances') },
  { id: 'gdlauncher', name: 'GDLauncher', process: 'GDLauncher.exe', root: (p) => joinPath(p.appData, 'gdlauncher_next', 'instances') },
  { id: 'lunar', name: 'Lunar Client', process: 'Lunar Client.exe', root: (p) => joinPath(p.userProfile, '.lunarclient') },
  { id: 'badlion', name: 'Badlion Client', process: 'Badlion Client.exe', root: (p) => joinPath(p.appData, '.minecraft', 'Badlion Client') },
  { id: 'feather', name: 'Feather Client', process: 'Feather Launcher.exe', root: (p) => joinPath(p.appData, '.feather') },
  { id: 'technic', name: 'Technic Launcher', process: 'TechnicLauncher.exe', root: (p) => joinPath(p.appData, '.technic', 'modpacks') },
  { id: 'hmcl', name: 'Hello Minecraft!', process: 'HMCL.exe', root: (p) => joinPath(p.userProfile, '.hmcl') },
];

/**
 * Reads a JSON file written by a launcher. Damaged or partially written files
 * must not remove the instance from the list, so parsing errors are logged and
 * reported as `null`.
 */
async function readJsonSafe(file, logger, label) {
  try {
    return await fsx.readJson(file);
  } catch (err) {
    if (logger) logger.warn(`${label || file} okunamadı: ${err.message}`);
    return null;
  }
}

const SEARCH_SKIP = [
  'assets',
  'libraries',
  'logs',
  'crash-reports',
  'screenshots',
  'saves',
  'cache',
  'versions',
  'resources',
  'resourcepacks',
  'shaderpacks',
  'datapacks',
  'schematics',
  'backups',
  'cosmetics',
  'textures',
];

function normalizeLoader(value) {
  const v = String(value || '').toLowerCase();
  if (!v) return null;
  if (v.includes('neoforge')) return 'neoforge';
  if (v.includes('fabric')) return 'fabric';
  if (v.includes('quilt')) return 'quilt';
  if (v.includes('forge')) return 'forge';
  if (v.includes('liteloader')) return 'liteloader';
  if (v.includes('optifine')) return 'optifine';
  if (v.includes('vanilla') || v === 'none') return 'vanilla';
  return null;
}

function cleanVersion(value) {
  if (!value) return null;
  const v = String(value);
  if (/^latest-/.test(v)) return null;
  const m = v.match(/(\d+\.\d+(?:\.\d+)?)/);
  return m ? m[1] : null;
}

/** Extracts the Minecraft version from a version folder name such as `1.20.1-forge-47.2.0`. */
function parseVersionId(id) {
  const name = String(id || '');
  let m = /^fabric-loader-([\d.]+)-(.+)$/.exec(name);
  if (m) return { loader: 'fabric', loaderVersion: m[1], gameVersion: cleanVersion(m[2]) };
  m = /^quilt-loader-([\d.]+)-(.+)$/.exec(name);
  if (m) return { loader: 'quilt', loaderVersion: m[1], gameVersion: cleanVersion(m[2]) };
  m = /^(\d[\d.]*)-forge-([\d.]+)$/.exec(name);
  if (m) return { loader: 'forge', loaderVersion: m[2], gameVersion: m[1] };
  m = /^(\d[\d.]*)-neoforge-([\d.]+)$/.exec(name);
  if (m) return { loader: 'neoforge', loaderVersion: m[2], gameVersion: m[1] };
  m = /^neoforge-([\d.]+)$/.exec(name);
  if (m) return { loader: 'neoforge', loaderVersion: m[1], gameVersion: null };
  m = /^forge-([\d.]+)-(\d[\d.]*)$/.exec(name);
  if (m) return { loader: 'forge', loaderVersion: m[1], gameVersion: m[2] };
  m = /^(\d[\d.]*)-optifine-(.+)$/.exec(name);
  if (m) return { loader: 'optifine', loaderVersion: m[2], gameVersion: m[1] };
  m = /^(\d[\d.]*)$/.exec(name);
  if (m) return { loader: null, loaderVersion: null, gameVersion: m[1] };
  return { loader: null, loaderVersion: null, gameVersion: cleanVersion(name) };
}

async function detectFromVersions(gameDir) {
  const versionsDir = joinPath(gameDir, 'versions');
  const names = await fsx.listDirs(versionsDir);
  let best = null;
  for (const name of names) {
    const parsed = parseVersionId(name);
    if (!parsed.gameVersion && !parsed.loader) continue;
    let gameVersion = parsed.gameVersion;
    if (!gameVersion) {
      const meta = await fsx.readJson(joinPath(versionsDir, name, `${name}.json`));
      gameVersion = cleanVersion(meta && meta.inheritsFrom);
    }
    const candidate = { loader: parsed.loader, loaderVersion: parsed.loaderVersion, gameVersion };
    if (!best) {
      best = candidate;
      continue;
    }
    const score = (c) => (c.loader && c.loader !== 'optifine' ? 2 : 1) + (c.gameVersion ? 1 : 0);
    if (score(candidate) > score(best)) best = candidate;
    else if (score(candidate) === score(best) && candidate.gameVersion && best.gameVersion && compareVersions(candidate.gameVersion, best.gameVersion) > 0) {
      best = candidate;
    }
  }
  return best;
}

async function countMods(modsDir) {
  if (!modsDir) return 0;
  const entries = await fsx.listDir(modsDir);
  let count = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const lower = entry.name.toLowerCase();
    if (lower.endsWith('.jar') || lower.endsWith('.jar.disabled')) count++;
  }
  return count;
}

async function finalize(base) {
  const gameDir = base.gameDir;
  const optionsPath = joinPath(gameDir, 'options.txt');
  const hasOptions = await fsx.isFile(optionsPath);
  const modsDir = joinPath(gameDir, 'mods');
  const hasMods = await fsx.isDir(modsDir);
  const modCount = hasMods ? await countMods(modsDir) : 0;

  let loader = normalizeLoader(base.loader);
  let loaderVersion = base.loaderVersion || null;
  let gameVersion = cleanVersion(base.gameVersion);

  if (!loader || !gameVersion) {
    const detected = await detectFromVersions(gameDir);
    if (detected) {
      if (!loader) loader = detected.loader;
      if (!loaderVersion) loaderVersion = detected.loaderVersion;
      if (!gameVersion) gameVersion = detected.gameVersion;
    }
  }
  if (!loader) loader = modCount > 0 ? 'unknown' : 'vanilla';

  const identity = hasOptions ? optionsPath : base.jvm?.configPath || gameDir;
  return {
    id: `${base.launcherId}:${shortHash(identity)}`,
    launcherId: base.launcherId,
    launcherName: base.launcherName,
    name: base.name,
    gameDir,
    optionsPath: hasOptions ? optionsPath : null,
    modsDir: hasMods ? modsDir : null,
    modCount,
    gameVersion: gameVersion || null,
    loader,
    loaderVersion,
    jvm: base.jvm || { editable: false, format: null, configPath: null, current: { ramMb: null, args: '' } },
    lunarSettingsPath: base.lunarSettingsPath || null,
  };
}

function resolveDir(root, dir) {
  if (!dir) return root;
  if (/^[a-zA-Z]:[\\/]/.test(dir) || /^\\\\/.test(dir) || dir.startsWith('/')) return dir;
  return joinPath(root, dir);
}

async function scanOfficial(def, root) {
  const profileFile = joinPath(root, 'launcher_profiles.json');
  const data = await fsx.readJson(profileFile);
  if (!data || typeof data.profiles !== 'object' || !data.profiles) return [];
  const out = [];
  for (const [key, profile] of Object.entries(data.profiles)) {
    if (!profile || typeof profile !== 'object') continue;
    const gameDir = resolveDir(root, profile.gameDir);
    const args = typeof profile.javaArgs === 'string' ? profile.javaArgs : '';
    out.push(
      await finalize({
        launcherId: def.id,
        launcherName: def.name,
        name: profile.name || key,
        gameDir,
        gameVersion: profile.lastVersionId,
        jvm: {
          editable: true,
          format: 'official',
          configPath: profileFile,
          profileKey: key,
          current: { ramMb: jvm.parseRamMb(jvm.tokenize(args)), args },
        },
      })
    );
  }
  return out;
}

async function scanModrinth(def, root, { logger } = {}) {
  const out = [];
  for (const dirName of await fsx.listDirs(root)) {
    const dir = joinPath(root, dirName);
    const profileFile = joinPath(dir, 'profile.json');
    const data = await readJsonSafe(profileFile, logger, profileFile);
    if (!data) {
      if (await fsx.isFile(joinPath(dir, 'options.txt'))) {
        out.push(await finalize({ launcherId: def.id, launcherName: def.name, name: dirName, gameDir: dir }));
      }
      continue;
    }
    const extra = data.java && Array.isArray(data.java.extra_arguments) ? data.java.extra_arguments : [];
    out.push(
      await finalize({
        launcherId: def.id,
        launcherName: def.name,
        name: data.name || dirName,
        gameDir: dir,
        gameVersion: data.game_version,
        loader: data.loader,
        loaderVersion: data.loader_version,
        jvm: {
          editable: true,
          format: 'modrinth',
          configPath: profileFile,
          current: {
            ramMb: data.memory && Number.isFinite(Number(data.memory.maximum)) ? Number(data.memory.maximum) : null,
            args: extra.join(' '),
          },
        },
      })
    );
  }
  return out;
}

async function scanCurseForge(def, root, { logger } = {}) {
  const out = [];
  for (const dirName of await fsx.listDirs(root)) {
    const dir = joinPath(root, dirName);
    const manifest = joinPath(dir, 'minecraftinstance.json');
    const data = await readJsonSafe(manifest, logger, manifest);
    if (!data) continue;
    const base = data.baseModLoader || {};
    out.push(
      await finalize({
        launcherId: def.id,
        launcherName: def.name,
        name: data.name || dirName,
        gameDir: dir,
        gameVersion: data.minecraftVersion,
        loader: base.name,
        loaderVersion: base.forgeVersion || base.loaderVersion || base.version || null,
        jvm: {
          editable: true,
          format: 'curseforge',
          configPath: manifest,
          current: {
            ramMb: Number.isFinite(Number(data.allocatedMemory)) && Number(data.allocatedMemory) > 0 ? Number(data.allocatedMemory) : null,
            args: typeof data.javaArgsOverride === 'string' ? data.javaArgsOverride : '',
          },
        },
      })
    );
  }
  return out;
}

async function scanPrism(def, root, { logger } = {}) {
  const out = [];
  for (const dirName of await fsx.listDirs(root)) {
    const dir = joinPath(root, dirName);
    const cfgPath = joinPath(dir, 'instance.cfg');
    if (!(await fsx.isFile(cfgPath))) continue;
    const { text } = await fsx.readTextAuto(cfgPath);
    const doc = ini.parseIni(text);
    const get = (key) => ini.getValue(doc, 'General', key);

    let gameDir = dir;
    for (const candidate of [joinPath(dir, '.minecraft'), joinPath(dir, 'minecraft')]) {
      if (await fsx.isDir(candidate)) {
        gameDir = candidate;
        break;
      }
    }

    let gameVersion = null;
    let loader = null;
    let loaderVersion = null;
    const packPath = joinPath(dir, 'mmc-pack.json');
    const pack = await readJsonSafe(packPath, logger, packPath);
    if (pack && Array.isArray(pack.components)) {
      for (const component of pack.components) {
        const uid = String(component.uid || '');
        if (uid === 'net.minecraft') gameVersion = component.version;
        else if (uid.includes('fabric')) {
          loader = 'fabric';
          loaderVersion = component.version;
        } else if (uid.includes('quilt')) {
          loader = 'quilt';
          loaderVersion = component.version;
        } else if (uid.includes('neoforge')) {
          loader = 'neoforge';
          loaderVersion = component.version;
        } else if (uid.includes('forge')) {
          loader = 'forge';
          loaderVersion = component.version;
        }
      }
    }

    const rawArgs = get('JvmArgs') !== null ? get('JvmArgs') : get('JavaArgs');
    const maxMem = Number(get('MaxMemAlloc'));
    out.push(
      await finalize({
        launcherId: def.id,
        launcherName: def.name,
        name: get('name') || dirName,
        gameDir,
        gameVersion,
        loader,
        loaderVersion,
        jvm: {
          editable: true,
          format: 'prism',
          configPath: cfgPath,
          current: { ramMb: Number.isFinite(maxMem) && maxMem > 0 ? maxMem : null, args: rawArgs || '' },
        },
      })
    );
  }
  return out;
}

async function scanATLauncher(def, root, { logger } = {}) {
  const out = [];
  for (const dirName of await fsx.listDirs(root)) {
    const dir = joinPath(root, dirName);
    const file = joinPath(dir, 'instance.json');
    const data = await readJsonSafe(file, logger, file);
    if (!data) continue;
    const mc = data.minecraft || {};
    const modLoader = mc.modLoader || data.modLoader || {};
    const launcher = data.launcher || {};
    const maxMem = Number(launcher.maximumMemory);
    out.push(
      await finalize({
        launcherId: def.id,
        launcherName: def.name,
        name: data.name || dirName,
        gameDir: dir,
        gameVersion: mc.version || data.version,
        loader: modLoader.type || modLoader.name,
        loaderVersion: modLoader.version || null,
        jvm: {
          editable: true,
          format: 'atlauncher',
          configPath: file,
          current: {
            ramMb: Number.isFinite(maxMem) && maxMem > 0 ? maxMem : null,
            args: typeof launcher.javaArguments === 'string' ? launcher.javaArguments : '',
          },
        },
      })
    );
  }
  return out;
}

async function scanGDLauncher(def, root, { logger } = {}) {
  const out = [];
  for (const dirName of await fsx.listDirs(root)) {
    const dir = joinPath(root, dirName);
    const file = joinPath(dir, 'instance.json');
    const data = await readJsonSafe(file, logger, file);
    if (!data) continue;
    let gameDir = dir;
    for (const candidate of [joinPath(dir, '.minecraft'), joinPath(dir, 'minecraft')]) {
      if (await fsx.isDir(candidate)) {
        gameDir = candidate;
        break;
      }
    }
    const memory = data.memory || {};
    const rawArgs = Array.isArray(data.javaArgs) ? data.javaArgs.join(' ') : typeof data.javaArgs === 'string' ? data.javaArgs : '';
    out.push(
      await finalize({
        launcherId: def.id,
        launcherName: def.name,
        name: data.name || dirName,
        gameDir,
        gameVersion: data.gameVersion || data.game_version,
        loader: data.modLoader || data.loader,
        loaderVersion: data.modLoaderVersion || data.loader_version || null,
        jvm: {
          editable: true,
          format: 'gdlauncher',
          configPath: file,
          current: { ramMb: Number.isFinite(Number(memory.max)) && Number(memory.max) > 0 ? Number(memory.max) : null, args: rawArgs },
        },
      })
    );
  }
  return out;
}

/** Clients whose layout is not profile based: look for options.txt files. */
async function scanBySearch(def, root, { maxDepth = 5 } = {}) {
  const out = [];
  const files = await fsx.findFiles(root, 'options.txt', { maxDepth, maxResults: 8, skip: SEARCH_SKIP });
  for (const file of files) {
    const gameDir = file.slice(0, Math.max(file.lastIndexOf('\\'), file.lastIndexOf('/')));
    const parts = gameDir.split(/[\\/]/).filter(Boolean);
    out.push(
      await finalize({
        launcherId: def.id,
        launcherName: def.name,
        name: parts.length ? parts[parts.length - 1] : def.name,
        gameDir,
      })
    );
  }
  return out;
}

async function scanLunar(def, root) {
  const settingsPath = joinPath(root, 'settings', 'game', 'settings.json');
  const hasSettings = await fsx.isFile(settingsPath);
  const out = await scanBySearch(def, root, { maxDepth: 6 });
  if (hasSettings) {
    if (out.length) {
      out[0].lunarSettingsPath = settingsPath;
    } else {
      out.push(
        await finalize({
          launcherId: def.id,
          launcherName: def.name,
          name: 'Lunar Client ayarları',
          gameDir: root,
          lunarSettingsPath: settingsPath,
        })
      );
    }
  }
  return out;
}

const SCANNERS = {
  official: scanOfficial,
  modrinth: scanModrinth,
  curseforge: scanCurseForge,
  prism: scanPrism,
  multimc: scanPrism,
  atlauncher: scanATLauncher,
  gdlauncher: scanGDLauncher,
  lunar: scanLunar,
  badlion: scanBySearch,
  feather: scanBySearch,
  technic: scanBySearch,
  hmcl: scanBySearch,
};

/**
 * Scans every known launcher root.
 * @returns {Promise<{launchers: Array, instances: Array}>}
 */
async function scanAll(paths, { logger } = {}) {
  const launchers = [];
  const instances = [];
  const seen = new Set();

  for (const def of LAUNCHERS) {
    const root = def.root(paths);
    const found = await fsx.isDir(root);
    const entry = { id: def.id, name: def.name, process: def.process, root, found, count: 0 };
    launchers.push(entry);
    if (!found) continue;
    try {
      const foundInstances = await SCANNERS[def.id](def, root, { logger });
      for (const instance of foundInstances) {
        const key = (instance.optionsPath || instance.gameDir || instance.id).toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        instances.push(instance);
        entry.count++;
      }
    } catch (err) {
      if (logger) logger.warn(`${def.name} taranamadı: ${err.message}`);
    }
  }

  return { launchers, instances };
}

function getLauncher(id) {
  return LAUNCHERS.find((l) => l.id === id) || null;
}

module.exports = {
  LAUNCHERS,
  SCANNERS,
  scanAll,
  getLauncher,
  normalizeLoader,
  cleanVersion,
  parseVersionId,
  detectFromVersions,
  countMods,
  finalize,
  resolveDir,
};
