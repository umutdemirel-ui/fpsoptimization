'use strict';

const path = require('path');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, shell, dialog } = require('electron');
const { createPlatform, detectPlatformKind } = require('./platform');
const { Logger } = require('./logger');
const { Settings } = require('./settings');
const { Journal } = require('./journal');
const { BackupService } = require('./backup');
const { TweakEngine } = require('./optimizer/engine');
const { GameDetector } = require('./optimizer/detector');
const { SessionManager } = require('./optimizer/session');
const { listBackgroundApps } = require('./optimizer/background');
const { buildCatalog, sanitizeCustomGame } = require('./optimizer/catalog');
const { findMinecraftProcess } = require('./optimizer/processUtil');
const { MinecraftService } = require('./games/minecraft');
const { ValorantService } = require('./games/valorant');
const { AppError, toUserMessage } = require('./util/errors');
const fsx = require('./util/fsx');

const ICON = path.join(__dirname, '..', 'renderer', 'img', 'icon.png');

// The demo mode uses the sandboxed simulation platform so the app can be
// explored without changing real Windows settings. See detectPlatformKind:
// `--demo` on the command line, `FPSOPT_DEMO=1` in the environment, or any
// non-Windows host all select it.
const platformKind = detectPlatformKind();

let mainWindow = null;
let tray = null;
let quitting = false;

const state = {
  platform: null,
  logger: null,
  settings: null,
  journal: null,
  backup: null,
  engine: null,
  detector: null,
  session: null,
  minecraft: null,
  valorant: null,
};

function userDataDir() {
  return app.getPath('userData');
}

function createServices() {
  const userData = userDataDir();
  state.logger = new Logger({ file: path.join(userData, 'logs', 'fps-optimizer.log') });
  state.settings = new Settings({ file: path.join(userData, 'settings.json'), logger: state.logger });
  state.journal = new Journal({ file: path.join(userData, 'tweaks-state.json'), logger: state.logger });
  state.backup = new BackupService({ root: path.join(userData, 'backups'), logger: state.logger });
  state.platform = createPlatform({ kind: platformKind, logger: state.logger, simRoot: path.join(userData, 'sim') });
  state.engine = new TweakEngine({
    platform: state.platform,
    journal: state.journal,
    logger: state.logger,
    getGpuTargets: collectGpuTargets,
  });
  state.session = new SessionManager({
    platform: state.platform,
    settings: state.settings,
    logger: state.logger,
    snapshotFile: path.join(userData, 'active-session.json'),
  });
  state.minecraft = new MinecraftService({ platform: state.platform, backup: state.backup, logger: state.logger });
  state.valorant = new ValorantService({ platform: state.platform, backup: state.backup, logger: state.logger });
  state.detector = new GameDetector({
    platform: state.platform,
    logger: state.logger,
    catalog: () => buildCatalog(state.settings.get('auto').customGames),
    intervalMs: 2000,
    confirm: 2,
  });
}

async function collectGpuTargets() {
  const targets = [];
  const seen = new Set();
  const add = (exePath) => {
    if (!exePath || seen.has(exePath.toLowerCase())) return;
    seen.add(exePath.toLowerCase());
    targets.push({ path: exePath });
  };
  try {
    const valorant = await state.valorant.status();
    if (valorant.gameExe) add(valorant.gameExe);
  } catch {
    /* Valorant not installed */
  }
  try {
    const java = await state.platform.findJava();
    for (const item of java) add(item.path);
  } catch {
    /* no java */
  }
  return targets;
}

// ------------------------------------------------------------------- renderer

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: '#0b0f16',
    title: 'FPS Optimizer',
    icon: ICON,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // The renderer only talks through the preload bridge, so it can run
      // inside Chromium's sandbox: a renderer compromise (a malicious image,
      // an engine bug) no longer has the app's full privileges.
      sandbox: true,
      spellcheck: false,
      additionalArguments: [
        `--fpsopt-platform=${process.platform}`,
        ...(platformKind === 'sim' ? ['--fpsopt-demo'] : []),
      ],
    },
  });

  const indexFile = path.join(__dirname, '..', 'renderer', 'index.html');
  const indexUrl = pathToFileURL(indexFile).href;
  mainWindow.loadFile(indexFile);
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('close', (event) => {
    const minimize = state.settings && state.settings.get('general').minimizeToTray;
    if (!quitting && minimize) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // The app is a single page: nothing should ever navigate the window away from
  // the packaged index.html (dropped link, future renderer bug). CSP does not
  // stop top level navigation, so it is blocked here.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== indexUrl) event.preventDefault();
  });
}

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function createTray() {
  // Rebuilding the menu must not leave the previous tray icon behind, otherwise
  // every auto-mode toggle adds another icon to the notification area.
  if (tray) {
    tray.destroy();
    tray = null;
  }
  try {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  } catch {
    return;
  }
  const menu = Menu.buildFromTemplate([
    {
      label: 'FPS Optimizer Aç',
      click: () => {
        if (!mainWindow) createWindow();
        mainWindow.show();
      },
    },
    {
      label: 'Otomatik oyun modu',
      type: 'checkbox',
      checked: state.settings.get('auto').enabled,
      click: async (item) => {
        await state.settings.set('auto', { enabled: item.checked });
        send('auto:update', state.settings.get('auto'));
      },
    },
    { type: 'separator' },
    {
      label: 'Çıkış',
      click: () => {
        // Do not flag the quit here: the 'before-quit' handler has to run so
        // the active game session is rolled back instead of being left behind.
        app.quit();
      },
    },
  ]);
  tray.setToolTip('FPS Optimizer');
  tray.setContextMenu(menu);
  tray.on('double-click', () => {
    if (!mainWindow) createWindow();
    mainWindow.show();
  });
}

// ------------------------------------------------------------------------ IPC

const HANDLERS = {
  'app:info': async () => ({
    name: app.getName(),
    version: app.getVersion(),
    electron: process.versions.electron,
    debug: Boolean(process.env.FPSOPT_DEBUG),
    sys: await state.platform.getSysInfo(),
    platform: state.platform.kind,
    platformLabel: state.platform.label,
    isAdmin: await state.platform.isAdmin(),
    logFile: state.logger.file,
    userData: app.getPath('userData'),
    isPackaged: app.isPackaged,
  }),

  'app:openUserData': async () => {
    shell.openPath(app.getPath('userData'));
    return true;
  },
  'app:openLogs': async () => {
    shell.openPath(path.join(app.getPath('userData'), 'logs'));
    return true;
  },
  'app:relaunchElevated': async () => {
    if (state.platform.kind === 'sim') return { ok: true, simulated: true };
    // End the active session before handing over: the elevated instance starts
    // immediately and must not inherit the temporary game-mode settings, and the
    // old process has to exit quickly so it releases the single-instance lock.
    if (state.session && state.session.getState().active) {
      await state.session.stop('relaunch').catch(() => {});
    }
    const ok = await state.platform.relaunchElevated();
    if (ok) {
      quitting = true;
      setTimeout(() => app.quit(), 250);
    }
    return { ok };
  },
  'app:confirm': async (_e, { title, message, detail, confirmLabel } = {}) => {
    const result = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      buttons: [confirmLabel || 'Devam', 'Vazgeç'],
      defaultId: 1,
      cancelId: 1,
      title: title || 'Onay',
      message: message || 'Devam etmek istiyor musunuz?',
      detail,
      noLink: true,
    });
    return result.response === 0;
  },

  'dashboard:data': async () => {
    // One status sweep, reused for both the list and the score: the UI polls
    // this channel every few seconds and each status check shells out.
    const [sysInfo, scoreList] = await Promise.all([state.platform.getSysInfo(), state.engine.statusAll()]);
    const score = state.engine.scoreFrom(scoreList);
    const cfg = state.settings.get('auto');
    return {
      score,
      sys: sysInfo,
      tweaks: scoreList,
      session: state.session.getState(),
      detected: state.detector.getCurrent(),
      auto: cfg,
      isAdmin: await state.platform.isAdmin(),
      platform: state.platform.kind,
    };
  },

  'tweaks:list': async () => ({
    tweaks: await state.engine.statusAll(),
    categories: state.engine.categories(),
    isAdmin: await state.platform.isAdmin(),
  }),
  'tweaks:status': async (_e, id) => state.engine.status(id),
  'tweaks:apply': async (_e, id) => state.engine.apply(id),
  'tweaks:revert': async (_e, id) => state.engine.revert(id),
  'tweaks:applyRecommended': async () => state.engine.applyRecommended(),
  'tweaks:revertAll': async () => state.engine.revertAll(),

  'games:list': async () => ({
    catalog: buildCatalog(state.settings.get('auto').customGames),
    running: state.detector.getCurrent(),
    session: state.session.getState(),
  }),
  'games:addCustom': async (_e, raw) => {
    const game = sanitizeCustomGame(raw);
    if (!game) throw new AppError('Oyun adı ve en az bir .exe dosya adı gerekli.');
    const cfg = state.settings.get('auto');
    const customGames = [...cfg.customGames.filter((g) => g.name.toLowerCase() !== game.name.toLowerCase()), { name: game.name, processes: game.processes }];
    await state.settings.set('auto', { customGames });
    return { ok: true, game };
  },
  'games:removeCustom': async (_e, name) => {
    const cfg = state.settings.get('auto');
    await state.settings.set('auto', { customGames: cfg.customGames.filter((g) => g.name !== name) });
    return { ok: true };
  },

  'background:list': async () => {
    const cfg = state.settings.get('auto');
    return listBackgroundApps(state.platform, cfg.backgroundApps);
  },
  'background:save': async (_e, names) => {
    const clean = (Array.isArray(names) ? names : []).filter((n) => typeof n === 'string');
    const auto = await state.settings.set('auto', { backgroundApps: clean });
    return auto.backgroundApps;
  },
  'background:kill': async (_e, names) => {
    const closed = await state.session.closeBackground(names);
    return { ok: true, closed };
  },

  'auto:get': async () => state.settings.get('auto'),
  'auto:set': async (_e, patch) => {
    const before = state.settings.get('auto');
    const auto = await state.settings.set('auto', patch || {});
    if (auto.enabled !== before.enabled) {
      if (auto.enabled) state.detector.start();
      else state.detector.stop();
    }
    if (auto.pollMs !== before.pollMs) {
      state.detector.intervalMs = auto.pollMs;
      if (state.detector.running) {
        state.detector.stop();
        state.detector.start();
      }
    }
    if (tray) createTray();
    return auto;
  },
  'auto:startTest': async () => {
    if (state.platform.kind !== 'sim') throw new AppError('Oyun simülasyonu yalnızca demo modunda kullanılabilir.');
    const { sim } = state.platform;
    return { ok: true, games: sim.games };
  },
  'auto:simulate': async (_e, gameId) => {
    if (state.platform.kind !== 'sim') throw new AppError('Oyun simülasyonu yalnızca demo modunda kullanılabilir.');
    if (gameId === null || gameId === undefined) await state.platform.sim.stopAllGames();
    else await state.platform.sim.startGame(gameId);
    return { ok: true };
  },
  'auto:simulateEvent': async (_e, type) => {
    if (state.platform.kind !== 'sim') throw new AppError('Oyun olayı simülasyonu yalnızca demo modunda kullanılabilir.');
    if (type === 'start') {
      const proc = { pid: 9001, name: 'VALORANT-Win64-Shipping.exe' };
      const game = { id: 'valorant', name: 'Valorant', kind: 'fps' };
      send('detector:game-start', { game, pid: proc.pid, name: proc.name, startedAt: Date.now() });
      const session = await state.session.start(game, proc);
      send('session:state', session);
      return session;
    }
    const session = await state.session.stop('simulated');
    send('session:state', session);
    return session;
  },
  'session:stop': async () => state.session.stop('manual'),

  'minecraft:scan': async () => state.minecraft.scan(),
  'minecraft:detail': async (_e, id) => state.minecraft.detail(id),
  'minecraft:applyPreset': async (_e, { id, presetId, opts }) => state.minecraft.applyPreset(id, presetId, opts || {}),
  'minecraft:applyJvm': async (_e, { id, ramMb, gc }) => state.minecraft.applyJvm(id, { ramMb, gc }),
  'minecraft:installMods': async (_e, { id, slugs }) => state.minecraft.installMods(id, slugs),
  'minecraft:restore': async (_e, { id, backupId }) => state.minecraft.restore(id, backupId),
  'minecraft:listBackups': async (_e, id) => state.minecraft.listBackups(id),

  'valorant:status': async () => state.valorant.status(),
  'valorant:applyPreset': async (_e, presetId) => state.valorant.applyPreset(presetId),
  'valorant:listBackups': async () => state.valorant.listBackups(),
  'valorant:restore': async (_e, backupId) => state.valorant.restore(backupId),

  'logs:list': async () => state.logger.list(300),
  'logs:clear': async () => {
    await state.logger.clear();
    return true;
  },

  'system:restorePoint': async () => state.platform.createRestorePoint(),
  'system:cleanTemp': async () => state.platform.cleanTemp(),
  'system:flushDns': async () => {
    await state.platform.flushDns();
    return { ok: true };
  },
  'system:findJava': async () => state.platform.findJava(),
  'system:findMinecraft': async () => findMinecraftProcess(state.platform),

  'settings:get': async () => state.settings.getAll(),
  'settings:set': async (_e, { key, patch }) => {
    const value = await state.settings.set(key, patch || {});
    if (key === 'general') {
      app.setLoginItemSettings({ openAtLogin: Boolean(value.startWithWindows), path: process.execPath });
      if (!value.minimizeToTray && mainWindow && !mainWindow.isVisible()) mainWindow.show();
    }
    return value;
  },

  'window:minimize': async () => {
    if (mainWindow) mainWindow.minimize();
    return true;
  },
  'window:maximize': async () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  },
  'window:close': async () => {
    if (mainWindow) mainWindow.close();
    return true;
  },
  'window:nav': async (_e, page) => {
    await state.settings.set('ui', { lastPage: String(page || 'panel') });
    return true;
  },
};

function registerIpc() {
  for (const [channel, handler] of Object.entries(HANDLERS)) {
    ipcMain.handle(channel, async (event, payload) => {
      try {
        return await handler(event, payload);
      } catch (err) {
        const message = toUserMessage(err);
        const isUser = Boolean(err && err.userFacing);
        if (state.logger) {
          if (isUser) state.logger.warn(message);
          else state.logger.error(`${channel}: ${err.message}`);
        }
        return { __error: message, userFacing: isUser, channel };
      }
    });
  }
}

// --------------------------------------------------------------------- boot

function wireEvents() {
  state.detector.on('game-start', async (current) => {
    try {
      send('detector:game-start', current);
      if (state.settings.get('auto').enabled) {
        await state.session.start(current.game, { pid: current.pid, name: current.name });
        send('session:state', state.session.getState());
      }
    } catch (err) {
      // A rejected start would otherwise surface only as an unhandled rejection.
      if (state.logger) state.logger.error(`Otomatik mod başlatılamadı: ${err.message}`);
      send('session:state', state.session.getState());
    }
  });
  state.detector.on('game-stop', async () => {
    try {
      send('detector:game-stop', state.detector.getCurrent());
      if (state.session.getState().active) {
        await state.session.stop('game-end');
        send('session:state', state.session.getState());
      }
    } catch (err) {
      if (state.logger) state.logger.error(`Oturum kapatılamadı: ${err.message}`);
    }
  });
  state.logger.on('entry', (entry) => send('log:entry', entry));
}

async function shutdownCleanup(reason) {
  try {
    if (state.detector) state.detector.stop();
    if (state.session && state.session.getState().active) await state.session.stop(reason);
  } catch (err) {
    if (state.logger) state.logger.warn(`Kapanış temizliği tamamlanamadı: ${err.message}`);
  }
}

async function startup() {
  app.setAppUserModelId('com.fpsoptimizer.app');
  createServices();
  if (state.platform.ready) await state.platform.ready();
  await state.logger.init();
  await state.settings.load();
  await state.journal.ensure();
  registerIpc();
  wireEvents();

  state.logger.info(
    `FPS Optimizer ${app.getVersion()} başlatıldı (${platformKind === 'sim' ? 'simülasyon modu' : 'Windows'}).`
  );
  await state.session.recoverStale().catch((err) => state.logger.warn(`Oturum kurtarma: ${err.message}`));

  createWindow();
  createTray();

  // A restore point is taken once per user-data folder, right before the app
  // is able to change system settings; Windows limits these to one per day.
  const restoreMarker = path.join(userDataDir(), 'restore-point.json');
  try {
    const needsRestorePoint =
      state.platform.kind === 'win' && state.settings.get('general').restorePoint && !(await fsx.readJson(restoreMarker));
    if (needsRestorePoint) {
      const result = await state.platform.createRestorePoint();
      if (result && result.ok) await fsx.writeJsonAtomic(restoreMarker, { at: Date.now(), message: result.message });
      else state.logger.warn(`Geri yükleme noktası oluşturulamadı: ${(result && result.message) || 'bilinmeyen hata'}`);
    }
  } catch (err) {
    state.logger.warn(`Geri yükleme noktası oluşturulamadı: ${err.message}`);
  }

  if (state.settings.get('auto').enabled) {
    state.detector.intervalMs = state.settings.get('auto').pollMs;
    state.detector.start();
    state.logger.info('Otomatik oyun modu etkin.');
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
    }
  });

  app.whenReady().then(startup).catch((err) => {
    console.error(err);
    dialog.showErrorBox('FPS Optimizer başlatılamadı', err.stack || err.message);
    app.quit();
  });

  app.on('window-all-closed', () => {
    if (!state.settings || !state.settings.get('general').minimizeToTray) app.quit();
  });

  // Every exit path (window close, tray menu, elevated relaunch, app.quit)
  // funnels through here so the temporary game-session settings - power plan,
  // muted notifications - are always restored before the process is gone.
  let shutdownStarted = false;
  app.on('before-quit', (event) => {
    event.preventDefault();
    if (shutdownStarted) return;
    shutdownStarted = true;
    quitting = true;
    const timeout = new Promise((resolve) => {
      const timer = setTimeout(resolve, 8000);
      if (timer.unref) timer.unref();
    });
    Promise.race([shutdownCleanup('app-quit'), timeout]).finally(() => app.exit(0));
  });
}

process.on('uncaughtException', (err) => {
  if (state.logger) state.logger.error(`Beklenmeyen hata: ${err.stack || err.message}`);
  console.error(err);
});
process.on('unhandledRejection', (err) => {
  if (state.logger) state.logger.error(`İşlenmeyen söz reddi: ${(err && err.stack) || err}`);
});

module.exports = { platformKind };
