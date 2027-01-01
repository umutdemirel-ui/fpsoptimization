'use strict';

const { EventEmitter } = require('events');
const fsp = require('fs').promises;
const fsx = require('../util/fsx');
const { PLANS } = require('../platform/win');
const { isProtected } = require('./background');

const NOTIFICATIONS = {
  hive: 'HKCU',
  key: 'Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings',
  name: 'NOC_GLOBAL_SETTING_TOASTS_ENABLED',
  type: 'REG_DWORD',
};

/**
 * Applies the temporary optimizations of a play session and restores the
 * previous state when the game ends. The snapshot is written to disk so an
 * interrupted session (crash, forced close) is rolled back on next start.
 */
class SessionManager extends EventEmitter {
  constructor({ platform, settings, logger, snapshotFile }) {
    super();
    this.platform = platform;
    this.settings = settings;
    this.logger = logger;
    this.snapshotFile = snapshotFile;
    this.active = null;
    this.busy = false;
    this.chain = Promise.resolve();
  }

  /**
   * Serialises start/stop. A game hand-off (the launcher closes while the
   * match process starts) fires "stop" and "start" back to back; queueing
   * guarantees the new session is not dropped by a stop that is still
   * cleaning up.
   */
  enqueue(work) {
    const run = this.chain.then(work, work);
    this.chain = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  getState() {
    if (!this.active) return { active: false, game: null, actions: [] };
    return {
      active: true,
      game: this.active.game,
      pid: this.active.pid,
      processName: this.active.name,
      startedAt: this.active.startedAt,
      durationMs: Date.now() - this.active.startedAt,
      actions: this.active.actions,
      // The renderer shows a warning count for these; without it every session
      // claimed "sorun yok" even when several steps had failed.
      problems: this.active.problems || [],
    };
  }

  async start(game, proc) {
    return this.enqueue(() => this.startNow(game, proc));
  }

  async startNow(game, proc) {
    if (this.active) return this.getState();
    this.busy = true;
    const snapshot = { game: game.id, pid: proc.pid, startedAt: Date.now(), powerPlan: null, notifications: null };
    const actions = [];
    const problems = [];

    // The snapshot is persisted *before* each change is applied (write-ahead).
    // If the app dies, the disk fills up or a write is blocked between the
    // snapshot and the change, recovery still sees the exact previous values
    // instead of leaving the machine on the temporary settings.
    const persist = () => fsx.writeJsonAtomic(this.snapshotFile, snapshot);

    try {
      const cfg = this.settings.get('auto');

      if (cfg.powerPlan) {
        try {
          const previous = await this.platform.power.getActivePlan();
          if (previous.guid !== PLANS.high) {
            snapshot.powerPlan = previous;
            await persist();
            await this.platform.power.setActivePlan(PLANS.high);
            actions.push('Güç planı: Yüksek performans');
          } else {
            actions.push('Güç planı zaten yüksek performans');
          }
        } catch (err) {
          problems.push(`Güç planı değiştirilemedi: ${err.message}`);
        }
      }

      if (cfg.notificationsOff) {
        try {
          const current = await this.platform.reg.read(NOTIFICATIONS.hive, NOTIFICATIONS.key, NOTIFICATIONS.name);
          if (!current.exists || String(current.value) !== '0x0') {
            snapshot.notifications = current;
            await persist();
            await this.platform.reg.write(NOTIFICATIONS.hive, NOTIFICATIONS.key, NOTIFICATIONS.name, NOTIFICATIONS.type, 0);
            actions.push('Bildirimler sessize alındı');
          }
        } catch (err) {
          problems.push(`Bildirimler kapatılamadı: ${err.message}`);
        }
      }

      if (cfg.priority && cfg.priority !== 'off' && proc.pid) {
        try {
          await this.platform.processes.setPriority(proc.pid, cfg.priority);
          actions.push(`İşlem önceliği: ${cfg.priority === 'aboveNormal' ? 'Normalin üstü' : 'Yüksek'}`);
        } catch (err) {
          problems.push(`İşlem önceliği ayarlanamadı: ${err.message}`);
        }
      }

      if (cfg.killBackground) {
        try {
          const closed = await this.closeBackground(cfg.backgroundApps || []);
          if (closed.length) actions.push(`${closed.length} arka plan uygulaması kapatıldı`);
        } catch (err) {
          problems.push(`Arka plan uygulamaları kapatılamadı: ${err.message}`);
        }
      }

      // Nothing was changed, or everything was already persisted per change.
      // This final write records a session with no actions so recovery is a
      // no-op; failing it must not fail the session itself.
      try {
        await persist();
      } catch (err) {
        problems.push(`Oturum kaydı yazılamadı: ${err.message}`);
      }

      this.active = {
        game: { id: game.id, name: game.name, kind: game.kind },
        pid: proc.pid,
        name: proc.name,
        startedAt: Date.now(),
        actions,
        problems,
        snapshot,
      };

      if (this.logger) {
        this.logger.success(`${game.name} için optimizasyon başladı${actions.length ? `: ${actions.join(', ')}` : '.'}`);
        for (const problem of problems) this.logger.warn(`${game.name}: ${problem}`);
      }
      this.emit('state', this.getState());
      return this.getState();
    } catch (err) {
      // An unexpected failure (a crash outside the per-step handlers) must not
      // leave the machine half-optimised with no way back.
      this.active = null;
      const rollbackProblems = await this.restoreSnapshot(snapshot).catch(() => []);
      await fsp.unlink(this.snapshotFile).catch(() => {});
      if (this.logger) {
        this.logger.error(`${game.name} oturumu başlatılamadı, uygulanan ayarlar geri alındı: ${err.message}`);
        for (const problem of rollbackProblems) this.logger.warn(problem);
      }
      throw err;
    } finally {
      this.busy = false;
    }
  }

  async stop(reason = 'game-end') {
    return this.enqueue(() => this.stopNow(reason));
  }

  async stopNow(reason = 'game-end') {
    if (!this.active) return this.getState();
    this.busy = true;
    try {
      const { snapshot, game } = this.active;
      const problems = await this.restoreSnapshot(snapshot);
      this.active = null;
      await fsp.unlink(this.snapshotFile).catch(() => {});
      if (this.logger) {
        this.logger.info(`${game.name} oturumu sona erdi (${reason}); ayarlar geri yüklendi.`);
        for (const problem of problems) this.logger.warn(problem);
      }
      this.emit('state', this.getState());
      return this.getState();
    } finally {
      this.busy = false;
    }
  }

  async restoreSnapshot(snapshot) {
    const problems = [];
    if (snapshot && snapshot.notifications) {
      try {
        const prev = snapshot.notifications;
        if (prev.exists) {
          await this.platform.reg.write(NOTIFICATIONS.hive, NOTIFICATIONS.key, NOTIFICATIONS.name, prev.type || NOTIFICATIONS.type, prev.value);
        } else {
          await this.platform.reg.remove(NOTIFICATIONS.hive, NOTIFICATIONS.key, NOTIFICATIONS.name);
        }
      } catch (err) {
        problems.push(`Bildirim ayarı geri yüklenemedi: ${err.message}`);
      }
    }
    if (snapshot && snapshot.powerPlan) {
      try {
        await this.platform.power.setActivePlan(snapshot.powerPlan.guid);
      } catch (err) {
        problems.push(`Güç planı geri yüklenemedi: ${err.message}`);
      }
    }
    return problems;
  }

  /** Rolls back a session that was interrupted by a crash or forced close. */
  async recoverStale() {
    const snapshot = await fsx.readJson(this.snapshotFile);
    if (!snapshot) return null;
    const problems = await this.restoreSnapshot(snapshot);
    await fsp.unlink(this.snapshotFile).catch(() => {});
    if (this.logger) {
      this.logger.warn('Yarım kalan bir oyun oturumu bulundu; ayarlar eski haline döndürüldü.');
      for (const problem of problems) this.logger.warn(problem);
    }
    return snapshot;
  }

  /** Terminates the given background applications by name. */
  async closeBackground(names) {
    const wanted = new Set((names || []).map((n) => String(n).toLowerCase()));
    if (!wanted.size) return [];
    const list = await this.platform.processes.list();
    const targets = list.filter((p) => wanted.has(String(p.name).toLowerCase()) && !isProtected(p.name) && p.pid !== process.pid);
    if (!targets.length) return [];
    const results = await this.platform.processes.kill(targets.map((p) => p.pid));
    return results.filter((r) => r.ok).map((r) => r.pid);
  }
}

module.exports = { SessionManager, NOTIFICATIONS };
