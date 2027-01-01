'use strict';

const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const { compareVersions } = require('../../util/text');

/**
 * Optional performance mod installer backed by the public Modrinth API.
 *
 * Nothing is downloaded unless the user asks for it. Files are fetched over
 * HTTPS from Modrinth's CDN and their SHA-512 hash is verified against the
 * hash published by the API before they are placed in the mods folder.
 */

const MODRINTH_API = 'https://api.modrinth.com/v2';
const USER_AGENT = 'fps-optimizer/0.1.0 (desktop; performance-mod-installer)';
const MAX_FILE_BYTES = 64 * 1024 * 1024;

// Modrinth project ids. Slugs are fine for most projects, but relying on the
// id keeps the lookup working even if a project is renamed.
const PERF_MODS = [
  {
    slug: 'sodium',
    projectId: 'AANobbMI',
    name: 'Sodium',
    benefit: 'Minecraft\'in çizim motorunu baştan yazar; en büyük FPS artışını bu mod sağlar.',
    loaders: ['fabric', 'quilt'],
    minMc: '1.14',
    core: true,
    conflicts: ['optifine'],
    fileMatch: /^(?!sodium-extra)sodium[-_.]/i,
  },
  {
    slug: 'lithium',
    name: 'Lithium',
    benefit: 'Oyun mantığını ve sunucu tarafı hesaplamalarını hızlandırır, takılmaları azaltır.',
    projectId: 'gvQqBUqZ',
    loaders: ['fabric', 'quilt'],
    minMc: '1.15',
    core: true,
    fileMatch: /^lithium[-_.]/i,
  },
  {
    slug: 'ferrite-core',
    name: 'FerriteCore',
    benefit: 'Bellek kullanımını azaltır; daha az çöp toplama duraksaması demektir.',
    loaders: ['fabric', 'quilt', 'forge', 'neoforge'],
    minMc: '1.16.5',
    core: true,
    fileMatch: /^ferrite[-_.]?core/i,
  },
  {
    slug: 'entityculling',
    name: 'Entity Culling',
    benefit: 'Görünmeyen varlıkları çizmez; kalabalık sahnelerde FPS artar.',
    loaders: ['fabric', 'quilt', 'forge', 'neoforge'],
    minMc: '1.16.5',
    core: true,
    fileMatch: /^entityculling[-_.]/i,
  },
  {
    slug: 'immediatelyfast',
    name: 'ImmediatelyFast',
    benefit: 'Arayüz ve metin çizimini toplu hale getirir; arayüz yoğunluğunda takılmayı azaltır.',
    loaders: ['fabric', 'quilt', 'forge', 'neoforge'],
    minMc: '1.16.5',
    core: true,
    fileMatch: /^immediatelyfast[-_.]/i,
  },
  {
    slug: 'sodium-extra',
    name: 'Sodium Extra',
    benefit: 'Sodium\'a ek görsel ve performans seçenekleri ekler.',
    loaders: ['fabric', 'quilt'],
    minMc: '1.16.5',
    core: false,
    requires: ['sodium'],
    fileMatch: /^sodium-extra[-_.]/i,
  },
  {
    slug: 'krypton',
    name: 'Krypton',
    benefit: 'Ağ yığınını optimize eder; çok oyunculu sunucularda gecikmeyi azaltmaya yardımcı olur.',
    loaders: ['fabric', 'quilt'],
    minMc: '1.16.5',
    core: false,
    fileMatch: /^krypton[-_.]/i,
  },
  {
    slug: 'memoryleakfix',
    name: 'Memory Leak Fix',
    benefit: 'Bilinen bellek sızıntılarını kapatır; uzun oturumlarda FPS düşüşünü önler.',
    loaders: ['fabric', 'quilt', 'forge', 'neoforge'],
    minMc: '1.16.5',
    core: false,
    fileMatch: /^memoryleakfix[-_.]/i,
  },
  {
    slug: 'smoothboot',
    name: 'Smooth Boot',
    benefit: 'Başlangıçta iş parçacıklarını dengeler; oyun daha hızlı açılır.',
    loaders: ['fabric', 'quilt', 'forge'],
    minMc: '1.16.5',
    core: false,
    fileMatch: /^smoothboot[-_.]/i,
  },
  {
    slug: 'dynamic-fps',
    name: 'Dynamic FPS',
    benefit: 'Oyun arka plandayken FPS\'i düşürerek sistemi rahatlatır.',
    loaders: ['fabric', 'quilt', 'forge', 'neoforge'],
    minMc: '1.16.5',
    core: false,
    fileMatch: /^dynamic[-_.]?fps/i,
  },
  {
    slug: 'moreculling',
    name: 'More Culling',
    benefit: 'Görünmeyen blok yüzlerini çizmez; özellikle ağır mod paketlerinde etkilidir.',
    loaders: ['fabric', 'quilt', 'forge', 'neoforge'],
    minMc: '1.16.5',
    core: false,
    fileMatch: /^moreculling[-_.]/i,
  },
  {
    slug: 'embeddium',
    name: 'Embeddium',
    benefit: 'Forge için Sodium benzeri çizim motoru; büyük FPS artışı sağlar.',
    loaders: ['forge', 'neoforge'],
    minMc: '1.20.1',
    core: true,
    conflicts: ['optifine', 'rubidium'],
    fileMatch: /^embeddium[-_.]/i,
  },
  {
    slug: 'rubidium',
    name: 'Rubidium',
    benefit: 'Eski Forge sürümleri (1.16.5–1.19.2) için Sodium tabanlı çizim motoru.',
    loaders: ['forge'],
    minMc: '1.16.5',
    maxMc: '1.19.2',
    core: true,
    conflicts: ['optifine', 'embeddium'],
    fileMatch: /^rubidium[-_.]/i,
  },
  {
    slug: 'phosphor',
    name: 'Phosphor',
    benefit: '1.16.5 ve öncesi için ışıklandırma motorunu hızlandırır.',
    loaders: ['fabric'],
    maxMc: '1.16.5',
    core: true,
    fileMatch: /^phosphor[-_.]/i,
  },
];

function loadersFor(loader) {
  switch (loader) {
    case 'fabric':
      return ['fabric'];
    case 'quilt':
      return ['quilt', 'fabric'];
    case 'forge':
      return ['forge'];
    case 'neoforge':
      return ['neoforge'];
    default:
      return [];
  }
}

function inRange(version, min, max) {
  if (!version) return false;
  if (min && compareVersions(version, min) < 0) return false;
  if (max && compareVersions(version, max) > 0) return false;
  return true;
}

/**
 * Returns the curated mods that can run on the given instance.
 * @param {{loader: string, gameVersion: string|null}} instance
 */
function applicableMods({ loader, gameVersion }) {
  const loaders = loadersFor(loader);
  if (!loaders.length || !gameVersion) return [];
  return PERF_MODS.filter((mod) => mod.loaders.some((l) => loaders.includes(l)) && inRange(gameVersion, mod.minMc, mod.maxMc)).map((mod) => ({
    slug: mod.slug,
    name: mod.name,
    benefit: mod.benefit,
    core: Boolean(mod.core),
    requires: mod.requires || [],
    conflicts: mod.conflicts || [],
    loaders: mod.loaders.filter((l) => loaders.includes(l)),
  }));
}

function getMod(slug) {
  return PERF_MODS.find((m) => m.slug === slug) || null;
}

/** Modrinth project id (or slug) used for the API lookup. */
function modProjectId(slug) {
  const mod = getMod(slug);
  return mod && mod.projectId ? mod.projectId : slug;
}

function hasOptiFine(files) {
  return files.some((f) => /optifine/i.test(f));
}

function detectInstalled(slugs, files) {
  const installed = new Set();
  for (const slug of slugs) {
    const mod = getMod(slug);
    if (mod && files.some((f) => mod.fileMatch.test(f))) installed.add(slug);
  }
  return installed;
}

function abortSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  if (timer.unref) timer.unref();
  return controller.signal;
}

async function fetchJson(url, { fetchImpl = fetch, timeoutMs = 30000 } = {}) {
  const res = await fetchImpl(url, {
    headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
    signal: abortSignal(timeoutMs),
  });
  if (!res.ok) {
    const err = new Error(`Modrinth API hatası: HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/**
 * Finds the best matching release of a mod.
 * @returns {Promise<object|null>} Modrinth version object or null
 */
async function resolveVersion(slug, { gameVersion, loaders }, options = {}) {
  const base = options.baseUrl || MODRINTH_API;
  const query = `game_versions=${encodeURIComponent(JSON.stringify([gameVersion]))}&loaders=${encodeURIComponent(JSON.stringify(loaders))}`;
  const project = modProjectId(slug);
  const versions = await fetchJson(`${base}/project/${encodeURIComponent(project)}/version?${query}`, options);
  if (!Array.isArray(versions) || !versions.length) return null;
  const usable = versions.filter((v) => v && Array.isArray(v.files) && v.files.length);
  if (!usable.length) return null;
  const stable = usable.filter((v) => v.version_type === 'release');
  const pool = stable.length ? stable : usable;
  pool.sort((a, b) => String(b.date_published || '').localeCompare(String(a.date_published || '')));
  return pool[0];
}

function pickFile(version) {
  return version.files.find((f) => f.primary) || version.files[0];
}

function safeFileName(name) {
  const base = path.basename(String(name || 'mod.jar'));
  const cleaned = base.replace(/[^\w.\-+() ]+/g, '_');
  if (!cleaned.toLowerCase().endsWith('.jar')) return `${cleaned}.jar`;
  return cleaned;
}

/** Yields the response body in chunks, whichever shape the fetch implementation uses. */
async function* bodyChunks(res) {
  const body = res.body;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        yield Buffer.from(value);
      }
    } finally {
      if (typeof reader.releaseLock === 'function') reader.releaseLock();
    }
  } else if (body && typeof body[Symbol.asyncIterator] === 'function') {
    for await (const chunk of body) yield Buffer.from(chunk);
  } else if (typeof res.arrayBuffer === 'function') {
    yield Buffer.from(await res.arrayBuffer());
  }
}

async function downloadFile(file, destPath, { fetchImpl = fetch, timeoutMs = 120000 } = {}) {
  const res = await fetchImpl(file.url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: abortSignal(timeoutMs),
  });
  if (!res.ok) throw new Error(`İndirme başarısız: HTTP ${res.status}`);
  // Reject an oversized file from its declared length before reading the body.
  const declared = Number(res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : NaN);
  if (Number.isFinite(declared) && declared > MAX_FILE_BYTES) {
    throw new Error('Dosya boyutu izin verilen sınırı aşıyor.');
  }

  // Stream into `<dest>.part` instead of buffering the whole jar: the size cap
  // is enforced while downloading (a server can understate content-length) and
  // a 64 MB mod never sits in the main process heap.
  const tmp = `${destPath}.part`;
  const hasher = file.hashes && file.hashes.sha512 ? crypto.createHash('sha512') : null;
  let received = 0;
  const handle = await fsp.open(tmp, 'w');
  try {
    for await (const chunk of bodyChunks(res)) {
      received += chunk.length;
      if (received > MAX_FILE_BYTES) throw new Error('Dosya boyutu izin verilen sınırı aşıyor.');
      if (hasher) hasher.update(chunk);
      await handle.write(chunk);
    }
    await handle.sync();
  } catch (err) {
    await handle.close().catch(() => {});
    await fsp.unlink(tmp).catch(() => {});
    throw err;
  }
  await handle.close();

  if (hasher && hasher.digest('hex') !== file.hashes.sha512) {
    await fsp.unlink(tmp).catch(() => {});
    throw new Error('Dosya bütünlük doğrulaması başarısız (SHA-512 uyuşmadı).');
  }

  await fsp.rename(tmp, destPath);
  return received;
}

/**
 * Installs the requested mods into a mods folder.
 *
 * @param {object} params
 * @param {string} params.modsDir
 * @param {string} params.gameVersion
 * @param {string} params.loader
 * @param {string[]} params.slugs
 * @param {string[]} [params.existingFiles] file names already in the mods folder
 * @param {object} [options] { fetchImpl, baseUrl, logger, onProgress }
 * @returns {Promise<Array>} per mod result
 */
async function installMods({ modsDir, gameVersion, loader, slugs, existingFiles = [] }, options = {}) {
  const { logger } = options;
  const loaders = loadersFor(loader);
  const results = [];
  if (!loaders.length) {
    return [{ slug: '*', status: 'error', message: 'Bu profil için uygun bir mod yükleyici bulunamadı.' }];
  }

  await fsp.mkdir(modsDir, { recursive: true });
  const files = existingFiles.filter((f) => f.toLowerCase().endsWith('.jar'));
  const optifine = hasOptiFine(files);
  const installed = detectInstalled(slugs, files);
  const selected = new Set(slugs);
  const isInstalled = (slug) => installed.has(slug) || files.some((f) => getMod(slug).fileMatch.test(f));

  // Drop mods whose requirements are not part of the selection.
  const queue = slugs.filter((slug) => {
    const mod = getMod(slug);
    if (!mod) {
      results.push({ slug, status: 'error', message: 'Bilinmeyen mod.' });
      return false;
    }
    if (mod.conflicts && mod.conflicts.includes('optifine') && optifine && !isInstalled(slug)) {
      results.push({ slug, name: mod.name, status: 'skipped', message: 'OptiFine ile uyumsuz; OptiFine kaldırılmadan kurulamaz.' });
      return false;
    }
    const conflicting = (mod.conflicts || []).find((c) => (selected.has(c) || installed.has(c)) && !isInstalled(slug));
    if (conflicting) {
      results.push({ slug, name: mod.name, status: 'skipped', message: `${conflicting} ile uyumsuz.` });
      return false;
    }
    const missing = (mod.requires || []).filter((r) => !selected.has(r) && !installed.has(r));
    if (missing.length) {
      results.push({ slug, name: mod.name, status: 'skipped', message: `Önce ${missing.join(', ')} kurulmalı.` });
      return false;
    }
    return true;
  });

  const backupDir = path.join(modsDir, '.fps-optimizer-disabled');
  let currentFiles = files.slice();

  for (const slug of queue) {
    const mod = getMod(slug);
    try {
      if (options.onProgress) options.onProgress({ slug, stage: 'resolve' });
      const version = await resolveVersion(slug, { gameVersion, loaders: mod.loaders.filter((l) => loaders.includes(l)) }, options);
      if (!version) {
        results.push({ slug, name: mod.name, status: 'unavailable', message: `${gameVersion} sürümü için uygun dosya bulunamadı.` });
        continue;
      }
      const file = pickFile(version);
      if (!file || !/^https:\/\//.test(String(file.url))) {
        results.push({ slug, name: mod.name, status: 'error', message: 'Geçerli bir indirme bağlantısı yok.' });
        continue;
      }
      const fileName = safeFileName(file.filename);
      const dest = path.join(modsDir, fileName);

      if (options.onProgress) options.onProgress({ slug, stage: 'download' });
      const bytes = await downloadFile(file, dest, options);

      // Disable older copies of the same mod so two versions never run together.
      const duplicates = currentFiles.filter((f) => f !== fileName && mod.fileMatch.test(f));
      if (duplicates.length) {
        await fsp.mkdir(backupDir, { recursive: true });
        for (const dup of duplicates) {
          await fsp.rename(path.join(modsDir, dup), path.join(backupDir, dup)).catch(() => {});
        }
      }
      currentFiles = currentFiles.filter((f) => !duplicates.includes(f));
      if (!currentFiles.includes(fileName)) currentFiles.push(fileName);

      results.push({
        slug,
        name: mod.name,
        status: 'installed',
        fileName,
        version: version.version_number,
        bytes,
        disabled: duplicates,
        message: `${fileName} kuruldu.`,
      });
      if (logger) logger.success(`${mod.name} kuruldu (${version.version_number}).`);
    } catch (err) {
      results.push({ slug, name: mod.name, status: 'error', message: err.message });
      if (logger) logger.warn(`${mod.name} kurulamadı: ${err.message}`);
    }
  }

  return results;
}

module.exports = {
  MODRINTH_API,
  PERF_MODS,
  loadersFor,
  applicableMods,
  detectInstalled,
  hasOptiFine,
  getMod,
  modProjectId,
  resolveVersion,
  installMods,
  safeFileName,
};
