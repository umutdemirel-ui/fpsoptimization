'use strict';

const fsp = require('fs').promises;
const path = require('path');
const { sanitizeName, shortHash, nowStamp } = require('./util/text');
const fsx = require('./util/fsx');

/**
 * Keeps timestamped copies of files before the optimizer edits them so that
 * every change can be undone. Backups live under the app's user data folder.
 */
class BackupService {
  constructor({ root, logger, keep = 12 }) {
    this.root = root;
    this.logger = logger;
    this.keep = keep;
    this.counter = 0;
  }

  dirFor(filePath) {
    const key = `${shortHash(String(filePath).toLowerCase())}-${sanitizeName(path.basename(filePath), 'file')}`;
    return path.join(this.root, key);
  }

  async create(filePath, { tag = 'backup' } = {}) {
    if (!(await fsx.isFile(filePath))) return null;
    const dir = this.dirFor(filePath);
    await fsx.ensureDir(dir);
    const stamp = `${nowStamp()}-${String(++this.counter).padStart(3, '0')}`;
    const name = `${stamp}__${sanitizeName(tag, 'backup')}__${sanitizeName(path.basename(filePath), 'file')}`;
    const dest = path.join(dir, name);
    await fsp.copyFile(filePath, dest);
    const stat = await fsp.stat(dest);
    if (this.logger) this.logger.info(`Yedek alındı: ${path.basename(filePath)} → ${name}`);
    await this.prune(filePath);
    return { id: name, file: filePath, createdAt: stat.mtimeMs, size: stat.size };
  }

  async list(filePath) {
    const dir = this.dirFor(filePath);
    const entries = await fsx.listDir(dir);
    const out = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const full = path.join(dir, entry.name);
      const stat = await fsx.statSafe(full);
      if (!stat) continue;
      const parts = entry.name.split('__');
      out.push({
        id: entry.name,
        file: filePath,
        tag: parts.length >= 3 ? parts[1] : 'backup',
        createdAt: stat.mtimeMs,
        size: stat.size,
      });
    }
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out;
  }

  async restore(filePath, id) {
    const dir = this.dirFor(filePath);
    const safeId = path.basename(String(id || ''));
    const source = path.join(dir, safeId);
    if (!(await fsx.isFile(source))) {
      throw new Error('Yedek bulunamadı.');
    }
    const { encoding } = await fsx.readTextAuto(filePath).catch(() => ({ encoding: 'utf8' }));
    const { text } = await fsx.readTextAuto(source);
    await fsx.writeTextAtomic(filePath, text, encoding);
    if (this.logger) this.logger.success(`Yedek geri yüklendi: ${path.basename(filePath)} ← ${safeId}`);
    return { ok: true, id: safeId };
  }

  async prune(filePath) {
    const list = await this.list(filePath);
    const extra = list.slice(this.keep);
    const dir = this.dirFor(filePath);
    for (const item of extra) {
      await fsp.unlink(path.join(dir, item.id)).catch(() => {});
    }
  }
}

module.exports = { BackupService };
