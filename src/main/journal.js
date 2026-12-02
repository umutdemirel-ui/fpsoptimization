'use strict';

const fsx = require('./util/fsx');

/**
 * Persistent record of what the optimizer changed, so every tweak can be
 * reverted to the exact value it had before.
 */
class Journal {
  constructor({ file, logger } = {}) {
    this.file = file;
    this.logger = logger;
    this.entries = null;
  }

  async load() {
    const data = await fsx.readJson(this.file);
    this.entries = data && typeof data.entries === 'object' && data.entries ? data.entries : {};
    return this.entries;
  }

  async ensure() {
    if (!this.entries) await this.load();
  }

  async save() {
    await fsx.writeJsonAtomic(this.file, { version: 1, entries: this.entries });
  }

  async set(id, data, meta = {}) {
    await this.ensure();
    this.entries[id] = { at: Date.now(), data, meta };
    await this.save();
  }

  async get(id) {
    await this.ensure();
    return this.entries[id] || null;
  }

  async has(id) {
    await this.ensure();
    return id in this.entries;
  }

  async remove(id) {
    await this.ensure();
    if (!(id in this.entries)) return false;
    delete this.entries[id];
    await this.save();
    return true;
  }

  async all() {
    await this.ensure();
    return { ...this.entries };
  }

  async ids() {
    await this.ensure();
    return Object.keys(this.entries);
  }
}

module.exports = { Journal };
