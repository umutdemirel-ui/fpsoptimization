'use strict';

const { EventEmitter } = require('events');
const { findMinecraftProcess } = require('./processUtil');

/**
 * Watches the process list and reports when a known game starts or stops.
 * A game must be seen in `confirm` consecutive polls before it counts, which
 * filters out short lived helper processes.
 */
class GameDetector extends EventEmitter {
  constructor({ platform, logger, catalog, intervalMs = 2000, confirm = 2 }) {
    super();
    this.platform = platform;
    this.logger = logger;
    this.catalog = catalog;
    this.intervalMs = intervalMs;
    this.confirm = confirm;
    this.timer = null;
    this.running = false;
    this.polling = false;
    this.current = null;
    this.candidates = new Map();
    this.missing = 0;
    this.changed = false;
    this.javaCache = new Map();
    this.lastError = null;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.missing = 0;
    this.changed = false;
    this.candidates.clear();
    this.tick();
    this.timer = setInterval(() => this.tick(), this.intervalMs);
    if (this.timer.unref) this.timer.unref();
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  getCurrent() {
    return this.current;
  }

  /** True when the last poll started or ended a game. */
  hasChanged() {
    return this.changed;
  }

  async tick() {
    if (this.polling || !this.running) return;
    this.polling = true;
    try {
      const list = await this.platform.processes.list();
      const byName = new Map();
      for (const proc of list) {
        const key = String(proc.name).toLowerCase();
        if (!byName.has(key)) byName.set(key, proc);
      }

      let found = null;
      for (const game of this.catalog()) {
        if (game.javaVerify) {
          const proc = await findMinecraftProcess(this.platform, list, this.javaCache);
          if (proc) {
            found = { game, proc };
            break;
          }
          continue;
        }
        for (const name of game.processes) {
          const proc = byName.get(String(name).toLowerCase());
          if (proc) {
            found = { game, proc };
            break;
          }
        }
        if (found) break;
      }

      this.lastError = null;

      if (found) {
        this.missing = 0;
        const id = found.game.id;
        const seen = (this.candidates.get(id) || 0) + 1;
        this.candidates.set(id, seen);

        // A different supported game took over (for example a launcher that
        // closes when the match starts): end the current session first.
        if (this.current && this.current.game.id !== id) {
          const ended = this.current;
          this.current = null;
          this.changed = true;
          if (this.logger) this.logger.info(`Oyun değişti: ${ended.game.name} → ${found.game.name}.`);
          this.emit('game-stop', ended);
        }

        if (!this.current && seen >= this.confirm) {
          this.candidates.clear();
          this.current = {
            game: { id: found.game.id, name: found.game.name, kind: found.game.kind },
            pid: found.proc.pid,
            name: found.proc.name,
            startedAt: Date.now(),
          };
          this.changed = true;
          if (this.logger) this.logger.info(`Oyun algılandı: ${found.game.name} (${found.proc.name}, PID ${found.proc.pid}).`);
          this.emit('game-start', this.current);
        }
      } else {
        this.candidates.clear();
        this.missing++;
        if (this.current && this.missing >= this.confirm) {
          const ended = this.current;
          this.current = null;
          this.missing = 0;
          this.changed = true;
          if (this.logger) this.logger.info(`Oyun kapandı: ${ended.game.name}.`);
          this.emit('game-stop', ended);
        }
      }
    } catch (err) {
      if (this.lastError !== err.message) {
        this.lastError = err.message;
        if (this.logger) this.logger.warn(`Oyun algılama hatası: ${err.message}`);
      }
    } finally {
      this.polling = false;
    }
  }
}

module.exports = { GameDetector };
