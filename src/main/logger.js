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
  constructor({ file, max = 500 } = {}) {
    super();
    this.file = file;
    this.max = max;
    this.buffer = [];
    this.seq = 0;
    this.ready = false;
  }

  async init() {
    if (this.ready || !this.file) return;
    await fsx.ensureDir(path.dirname(this.file));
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
    fsp.appendFile(this.file, line, 'utf8').catch(() => {});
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

  clear() {
    this.buffer = [];
    this.emit('cleared');
  }
}

module.exports = { Logger };
