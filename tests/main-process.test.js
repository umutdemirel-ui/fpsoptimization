'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * Electron cannot run in this environment, so `electron` is replaced with a
 * small stub. Loading main.js exercises everything that happens at startup:
 * service construction, IPC registration, tray creation and the first render
 * of the window. It catches missing requires, typos and handler wiring bugs.
 */

const MAIN = path.join(__dirname, '..', 'src', 'main', 'main.js');

function makeElectronStub(userData) {
  const calls = { handlers: new Map(), windows: [], tray: 0, trayDestroyed: 0, trayMenu: null, sent: [], quit: 0, loginItem: null };
  const listeners = new Map();

  const app = {
    getPath: (name) => (name === 'userData' ? userData : path.join(userData, name)),
    getVersion: () => '0.1.0',
    getName: () => 'FPS Optimizer',
    setAppUserModelId: () => {},
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(),
    quit: () => {
      // Electron fires 'before-quit' before quitting; do the same so the
      // shutdown path is exercised the way a real quit triggers it.
      calls.quit++;
      const handler = listeners.get('before-quit');
      if (handler) {
        let prevented = false;
        handler({ preventDefault: () => (prevented = true) });
        calls.quitPrevented = prevented;
      }
    },
    exit: () => {
      calls.quit++;
    },
    setLoginItemSettings: (value) => {
      calls.loginItem = value;
    },
    on: (event, handler) => {
      listeners.set(event, handler);
    },
    isPackaged: false,
  };

  class BrowserWindow {
    constructor(options) {
      this.options = options;
      this.destroyed = false;
      this.maximized = false;
      this.visible = true;
      const webContents = {
        handlers: {},
        send: (channel, payload) => calls.sent.push({ channel, payload }),
        setWindowOpenHandler: (handler) => {
          webContents.openHandler = handler;
        },
        on: (event, handler) => {
          webContents.handlers[event] = handler;
        },
      };
      this.webContents = webContents;
      calls.windows.push(this);
    }
    loadFile() {
      this.loaded = true;
    }
    once(event, handler) {
      if (event === 'ready-to-show') this.readyToShow = handler;
    }
    on(event, handler) {
      this[`on_${event}`] = handler;
    }
    show() {
      this.visible = true;
    }
    hide() {
      this.visible = false;
    }
    isDestroyed() {
      return this.destroyed;
    }
    isMinimized() {
      return false;
    }
    isMaximized() {
      return this.maximized;
    }
    maximize() {
      this.maximized = true;
    }
    unmaximize() {
      this.maximized = false;
    }
    minimize() {}
    restore() {}
    close() {
      const handler = this.on_close;
      if (handler) {
        let prevented = false;
        handler({ preventDefault: () => (prevented = true) });
        if (prevented) {
          this.visible = false;
          return;
        }
      }
      this.destroyed = true;
      if (this.on_closed) this.on_closed();
    }
  }

  const electron = {
    app,
    BrowserWindow,
    Tray: class {
      constructor() {
        calls.tray++;
      }
      setToolTip() {}
      setContextMenu(menu) {
        calls.trayMenu = menu;
      }
      destroy() {
        calls.trayDestroyed++;
      }
      on() {}
    },
    Menu: { buildFromTemplate: (template) => ({ template }) },
    ipcMain: {
      handle: (channel, handler) => calls.handlers.set(channel, handler),
    },
    nativeImage: { createFromPath: () => ({ resize: () => ({}) }) },
    shell: { openPath: async () => '', openExternal: async () => {} },
    dialog: {
      showMessageBox: async () => ({ response: 0 }),
      showErrorBox: () => {},
    },
    __calls: calls,
    __listeners: listeners,
  };
  return electron;
}

async function bootMain(t) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'fpsopt-main-'));
  const electron = makeElectronStub(userData);
  const originalLoad = Module._load;
  Module._load = function load(request, parent, isMain) {
    if (request === 'electron') return electron;
    return originalLoad.call(this, request, parent, isMain);
  };
  delete require.cache[MAIN];
  let error = null;
  try {
    require(MAIN);
    // startup() is scheduled by app.whenReady().then(...)
    await new Promise((resolve) => setTimeout(resolve, 400));
  } catch (err) {
    error = err;
  } finally {
    Module._load = originalLoad;
  }
  t.after(() => {
    delete require.cache[MAIN];
    fs.rmSync(userData, { recursive: true, force: true });
  });
  return { electron, error, userData, calls: electron.__calls };
}

test('main process boots, registers IPC and opens the window', async (t) => {
  const { error, calls, userData } = await bootMain(t);
  assert.equal(error, null, `startup threw: ${error && error.stack}`);
  assert.ok(calls.windows.length >= 1, 'a BrowserWindow is created');
  const win = calls.windows[0];
  assert.equal(win.loaded, true);
  assert.ok(win.options.webPreferences.contextIsolation);
  assert.equal(win.options.webPreferences.nodeIntegration, false);
  assert.equal(win.options.webPreferences.sandbox, true, 'the renderer runs sandboxed');
  assert.ok(
    win.options.webPreferences.additionalArguments.some((arg) => arg.startsWith('--fpsopt-platform=')),
    'the preload learns the platform through a command-line switch'
  );
  assert.ok(win.options.webPreferences.preload.endsWith(path.join('preload', 'preload.js')));
  assert.equal(calls.tray, 1);
  assert.ok(calls.handlers.size >= 40, `handlers registered: ${calls.handlers.size}`);
  assert.ok(fs.existsSync(path.join(userData, 'logs', 'fps-optimizer.log')), 'logging starts at boot');
  assert.ok(fs.existsSync(path.join(userData, 'sim')), 'simulation platform is prepared');
});

test('handlers answer with real data and wrap errors in Turkish', async (t) => {
  const { calls, error } = await bootMain(t);
  assert.equal(error, null);
  const invoke = (channel, payload) => calls.handlers.get(channel)({ sender: null }, payload);

  const info = await invoke('app:info');
  assert.equal(info.name, 'FPS Optimizer');
  assert.equal(info.platform, 'sim');
  assert.ok(info.sys.cpu.name);
  assert.equal(info.isAdmin, true);

  const dashboard = await invoke('dashboard:data');
  assert.ok(dashboard.score.total > 0);
  assert.equal(dashboard.auto.enabled, false);
  assert.ok(Array.isArray(dashboard.tweaks));

  const applied = await invoke('tweaks:apply', 'game.dvrOff');
  assert.equal(applied.ok, true);
  assert.equal((await invoke('tweaks:status', 'game.dvrOff')).applied, true);
  assert.equal((await invoke('tweaks:revert', 'game.dvrOff')).ok, true);

  const scan = await invoke('minecraft:scan');
  assert.ok(scan.instances.length >= 4);
  const detail = await invoke('minecraft:detail', scan.instances[0].id);
  assert.ok(detail.summary.length > 0);

  const valorant = await invoke('valorant:status');
  assert.equal(valorant.installed, true);

  const auto = await invoke('auto:set', { enabled: true, priority: 'aboveNormal' });
  assert.equal(auto.enabled, true);
  assert.equal(auto.priority, 'aboveNormal');
  const invalid = await invoke('auto:set', { priority: 'ultra' });
  assert.equal(invalid.priority, 'high', 'invalid values fall back to the default priority');

  const unknown = await invoke('tweaks:apply', 'does.notExist');
  assert.match(unknown.__error, /Bilinmeyen ayar/);
  assert.equal(unknown.userFacing, true);

  const logs = await invoke('logs:list');
  assert.ok(logs.length > 0);
});

test('game detection drives a session through the IPC bridge', async (t) => {
  const { calls, error } = await bootMain(t);
  assert.equal(error, null);
  const invoke = (channel, payload) => calls.handlers.get(channel)({ sender: null }, payload);

  await invoke('auto:set', { enabled: true });
  const start = await invoke('auto:simulateEvent', 'start');
  assert.equal(start.active, true);
  assert.equal(start.game.name, 'Valorant');
  assert.ok(start.actions.length >= 2);

  const live = calls.sent.filter((message) => message.channel === 'session:state');
  assert.ok(live.length >= 1, 'the renderer is notified');

  const stop = await invoke('auto:simulateEvent', 'stop');
  assert.equal(stop.active, false);
  const dashboard = await invoke('dashboard:data');
  assert.equal(dashboard.score.total > 0, true);
});

test('settings changes are persisted for the next launch', async (t) => {
  const { calls, error, userData } = await bootMain(t);
  assert.equal(error, null);
  const invoke = (channel, payload) => calls.handlers.get(channel)({ sender: null }, payload);
  await invoke('settings:set', { key: 'general', patch: { startWithWindows: true, minimizeToTray: false } });
  assert.ok(calls.loginItem, 'login item is updated');
  assert.equal(calls.loginItem.openAtLogin, true);
  const settings = JSON.parse(fs.readFileSync(path.join(userData, 'settings.json'), 'utf8'));
  assert.equal(settings.general.startWithWindows, true);
  assert.equal(settings.general.minimizeToTray, false);
});

test('closing the window hides it when tray mode is on', async (t) => {
  const { calls, error } = await bootMain(t);
  assert.equal(error, null);
  const win = calls.windows[0];
  win.close();
  assert.equal(win.destroyed, false, 'the app keeps running in the tray');
  assert.equal(win.visible, false);
  win.show();
  assert.equal(win.visible, true);

  const invoke = (channel, payload) => calls.handlers.get(channel)({ sender: null }, payload);
  await invoke('settings:set', { key: 'general', patch: { minimizeToTray: false } });
  win.close();
  assert.equal(win.destroyed, true, 'with tray mode off the window really closes');
});

test('quitting from the tray restores an active session before the process exits', async (t) => {
  const { calls, error } = await bootMain(t);
  assert.equal(error, null);
  const invoke = (channel, payload) => calls.handlers.get(channel)({ sender: null }, payload);

  await invoke('auto:set', { enabled: true });
  const start = await invoke('auto:simulateEvent', 'start');
  assert.equal(start.active, true);

  // Same path the user takes: the tray item, which must not skip the cleanup.
  const quitItem = calls.trayMenu.template.find((item) => item.label === 'Çıkış');
  assert.ok(quitItem, 'the tray exposes a quit item');
  quitItem.click();

  assert.equal(calls.quitPrevented, true, 'the quit is postponed until the cleanup finished');

  let dashboard = null;
  for (let i = 0; i < 100; i++) {
    dashboard = await invoke('dashboard:data');
    if (!dashboard.session.active) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(dashboard.session.active, false, 'the game session was rolled back');
  assert.ok(calls.quit >= 1, 'the process exits after the cleanup');
});

test('rebuilding the tray does not leave the old icon behind', async (t) => {
  const { calls, error } = await bootMain(t);
  assert.equal(error, null);
  const invoke = (channel, payload) => calls.handlers.get(channel)({ sender: null }, payload);
  assert.equal(calls.tray, 1);

  await invoke('auto:set', { enabled: true });
  assert.equal(calls.tray, 2, 'the menu was rebuilt');
  assert.equal(calls.trayDestroyed, 1, 'the previous tray was destroyed first');
  assert.ok(Array.isArray(calls.trayMenu.template), 'the rebuilt tray has a menu');
});

test('the window cannot navigate away from the packaged page', async (t) => {
  const { calls, error } = await bootMain(t);
  assert.equal(error, null);
  const win = calls.windows[0];
  const guard = win.webContents.handlers && win.webContents.handlers['will-navigate'];
  assert.equal(typeof guard, 'function', 'main.js guards will-navigate');

  const external = { preventDefault: () => (external.prevented = true) };
  guard(external, 'https://evil.example/');
  assert.equal(external.prevented, true, 'external navigation is blocked');

  const internal = { preventDefault: () => (internal.prevented = true) };
  guard(internal, 'file:///app/src/renderer/index.html');
  assert.equal(internal.prevented, true, 'other file URLs are blocked too');
});
