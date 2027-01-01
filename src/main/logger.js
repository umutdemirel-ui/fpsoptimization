'use strict';

const { EventEmitter } = require('events');
const fsp = require('fs').promises;
const path = require('path');
const fsx = require('./util/fsx');

const LEVELS = ['info', 'success', 'warn', 'error'];

/**
 * Small file logger with an in-memory ring buffer so the UI can show the
 * recent history without reading the log file.
 */
class Logger extends EventEmitter {
  constructor({ file, max = 500, maxBytes = 2 * 1024 * 1024 } = {}) {
    super();
    this.file = file;
    this.max = max;
    this.maxBytes = maxBytes;
    this.buffer = [];
    this.seq = 0;
    this.ready = false;
    this.bytes = 0;
    this.rotating = false;
    // Appends are serialised so lines never interleave and so a rotation is
    // ordered after the writes that preceded it.
    this.queue = Promise.resolve();
  }

  async init() {
    if (this.ready || !this.file) return;
    await fsx.ensureDir(path.dirname(this.file));
    const stat = await fsx.statSafe(this.file);
    this.bytes = stat ? stat.size : 0;
    this.ready = true;
  }

  log(level, message) {
    const entry = {
      id: ++this.seq,
      at: Date.now(),
      level: LEVELS.includes(level) ? level : 'info',
      message: String(message == null ? '' : message),
    };
    this.buffer.push(entry);
    if (this.buffer.length > this.max) this.buffer.shift();
    this.write(entry);
    this.emit('entry', entry);
    return entry;
  }

  write(entry) {
    if (!this.file) return;
    const line = `${new Date(entry.at).toISOString()} [${entry.level}] ${entry.message}\n`;
    this.bytes += Buffer.byteLength(line, 'utf8');
    this.queue = this.queue.then(() => fsp.appendFile(this.file, line, 'utf8')).catch(() => {});
    if (this.bytes > this.maxBytes) this.rotate();
  }

  /** Keeps the log bounded: the previous content is moved to `<file>.1`. */
  rotate() {
    if (this.rotating) return;
    this.rotating = true;
    this.bytes = 0;
    this.queue = this.queue
      .then(() => fsp.rename(this.file, `${this.file}.1`))
      .catch(() => {})
      .finally(() => {
        this.rotating = false;
      });
  }

  info(message) {
    return this.log('info', message);
  }

  success(message) {
    return this.log('success', message);
  }

  warn(message) {
    return this.log('warn', message);
  }

  error(message) {
    return this.log('error', message);
  }

  list(limit = 200) {
    return this.buffer.slice(-Math.max(1, limit)).reverse();
  }

  /**
   * Empties the in-memory history and the file on disk. Without truncating the
   * file the UI's "log cleared" action would only hide the old lines and the
   * log would keep growing for the lifetime of the installation.
   */
  async clear() {
    this.buffer = [];
    this.bytes = 0;
    if (this.file) {
      this.queue = this.queue.then(() => fsp.truncate(this.file, 0)).catch(() => {});
      await this.queue;
    }
    this.emit('cleared');
  }
}

module.exports = { Logger };
