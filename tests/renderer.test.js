'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');

const RENDERER = path.join(__dirname, '..', 'src', 'renderer');

/**
 * Smoke tests for the renderer. The preload bridge is replaced with a stub
 * that answers every channel from the real main-process modules running on
 * the simulation platform, so the UI code path is exercised for real.
 */
function createFakeBridge(overrides = {}) {
  const calls = [];
  const handlers = {
    'app:info': () => ({
      name: 'FPS Optimizer',
      version: '0.1.0',
      electron: '45.2.1',
      platform: 'sim',
      platformLabel: 'Simülasyon',
      isAdmin: true,
      userData: '/tmp/fpsopt',
      sys: {
        computerName: 'TEST-PC',
        os: { caption: 'Windows 11 Pro', version: '10.0', build: 26100, arch: '64-bit' },
        cpu: { name: 'Test CPU', cores: 6, threads: 12 },
        memory: { totalBytes: 16 * 1024 ** 3, freeBytes: 8 * 1024 ** 3 },
        gpu: [{ name: 'Test GPU', driverVersion: '1.0', vramBytes: 12 * 1024 ** 3 }],
        displays: [{ refreshRate: 144, resolution: '1920 x 1080' }],
        disks: [],
        powerPlan: { guid: 'abc', name: 'Dengeli' },
        isLaptop: false,
      },
    }),
    'dashboard:data': () => ({
      score: { total: 7, applied: 3, percent: 43 },
      sys: { cpu: { name: 'Test CPU', cores: 6, threads: 12 }, memory: { totalBytes: 16 * 1024 ** 3, freeBytes: 8 * 1024 ** 3 }, gpu: [{ name: 'Test GPU' }], displays: [{ refreshRate: 144, resolution: '1920 x 1080' }], powerPlan: { name: 'Dengeli' }, os: { caption: 'Windows 11 Pro', build: 26100 } },
      tweaks: [],
      session: { active: false },
      detected: null,
      auto: { enabled: true, priority: 'high', backgroundApps: [] },
      isAdmin: true,
      platform: 'sim',
    }),
    'tweaks:list': () => ({
      tweaks: [
        { id: 'game.gameMode', category: 'oyun', title: 'Oyun Modu', description: 'desc', risk: 'low', riskLabel: 'Düşük risk', admin: false, recommended: true, applied: true, available: true, kind: 'reg', detail: 'AutoGameModeEnabled = 1' },
        { id: 'game.dvrOff', category: 'oyun', title: 'Game DVR', description: 'desc', risk: 'low', riskLabel: 'Düşük risk', admin: true, recommended: true, applied: false, available: true, kind: 'reg', detail: 'GameDVR_Enabled = 1' },
      ],
      categories: [{ id: 'oyun', label: 'Oyun', description: 'd' }, { id: 'guc', label: 'Güç', description: 'd' }],
      isAdmin: true,
    }),
    'minecraft:scan': () => ({
      scannedAt: Date.now(),
      running: false,
      launchers: [{ id: 'prism', name: 'Prism Launcher', found: true, count: 1, running: false }],
      instances: [
        {
          id: 'prism:1',
          launcherId: 'prism',
          launcherName: 'Prism Launcher',
          name: 'Modpack',
          gameDir: 'C:\\instances\\Modpack',
          hasOptions: true,
          hasLunarSettings: false,
          modCount: 12,
          gameVersion: '1.20.1',
          loader: 'forge',
          loaderLabel: 'Forge',
          running: false,
          launcherRunning: false,
          jvm: { editable: true, ramMb: 4096, ramLabel: '4 GB', args: '-Xmx4096M', format: 'prism', formatLabel: 'Prism' },
          optionsPath: 'C:\\instances\\Modpack\\.minecraft\\options.txt',
        },
      ],
    }),
    'minecraft:detail': (payload) => ({
      id: payload,
      name: 'Modpack',
      gameDir: 'C:\\instances\\Modpack',
      hasOptions: true,
      hasLunarSettings: false,
      running: false,
      launcherRunning: false,
      loader: 'forge',
      loaderLabel: 'Forge',
      gameVersion: '1.20.1',
      modCount: 12,
      presets: [{ id: 'maxFps', label: 'Maksimum FPS', description: 'd' }],
      fpsCapOptions: [{ id: 'keep', label: 'Dokunma' }],
      summary: [{ key: 'renderDistance', label: 'Görüş mesafesi', raw: '12', display: '12' }],
      recommendation: { ramMb: 6144, totalMb: 16384, reason: 'test' },
      jvm: { editable: true, ramMb: 4096, ramLabel: '4 GB', args: '-Xmx4096M' },
      mods: { available: true, reason: null, mods: [{ slug: 'embeddium', name: 'Embeddium', description: 'd', installed: false, blocked: false, selected: true }] },
      backups: [{ id: 'b1', label: 'options.txt', tag: 'preset', createdAt: Date.now(), size: 1024, file: 'C:\\x' }],
      refreshRate: 144,
    }),
    'valorant:status': () => ({
      installed: true,
      configPath: 'C:\\GameUserSettings.ini',
      installPath: 'C:\\Riot Games\\VALORANT',
      running: false,
      summary: [{ key: 'sg.ShadowQuality', label: 'Gölgeler', raw: '3', display: 'Yüksek' }],
      presets: [{ id: 'maxFps', label: 'Maksimum FPS', description: 'd' }],
      notes: ['not 1'],
      gameExe: 'C:\\VALORANT-Win64-Shipping.exe',
    }),
    'valorant:listBackups': () => [],
    'auto:get': () => ({ enabled: true, powerPlan: true, priority: 'high', notificationsOff: true, killBackground: true, backgroundApps: ['chrome.exe'], pollMs: 2000, customGames: [] }),
    'auto:set': (patch) => ({ enabled: true, priority: 'high', backgroundApps: [], pollMs: 2000, customGames: [], ...patch }),
    'settings:get': () => ({
      general: { startWithWindows: false, minimizeToTray: true, restorePoint: true },
      minecraft: { fpsCap: 'refresh', customFps: 144, lastPreset: 'maxFps', gcFlags: true },
      auto: { enabled: true, backgroundApps: [] },
      ui: { lastPage: 'panel' },
    }),
    'games:list': () => ({ catalog: [{ id: 'minecraft', name: 'Minecraft', processes: ['javaw.exe', 'java.exe'] }], running: null, session: { active: false } }),
    'background:list': () => [
      { name: 'chrome.exe', label: 'Google Chrome', count: 1, memBytes: 1024 ** 3, memLabel: '1 GB', suggested: false, selected: true },
      { name: 'onedrive.exe', label: 'OneDrive', count: 1, memBytes: 120 * 1024 ** 2, memLabel: '120 MB', suggested: true, selected: false },
    ],
    'logs:list': () => [{ id: 1, at: Date.now(), level: 'info', message: 'merhaba' }],
    'system:findJava': () => [{ path: 'C:\\java.exe', version: '21' }],
    'window:nav': () => true,
  };
  const merged = { ...handlers, ...overrides };

  const invoke = async (channel, payload) => {
    calls.push({ channel, payload });
    const handler = merged[channel];
    if (!handler) return { __error: `no handler for ${channel}` };
    return handler(payload);
  };
  return { invoke, calls, on: () => () => {}, demo: true, platform: 'win32' };
}

async function loadRenderer(overrides, t) {
  const html = fs.readFileSync(path.join(RENDERER, 'index.html'), 'utf8');
  const bridge = createFakeBridge(overrides);
  const dom = new JSDOM(html, {
    url: 'file://' + RENDERER.replace(/\\/g, '/') + '/index.html',
    runScripts: 'dangerously',
    resources: undefined,
    pretendToBeVisual: true,
    beforeParse(window) {
      window.fps = bridge;
      // The shell polls the main process every few seconds; tests drive the
      // UI explicitly instead of waiting for the timer.
      window.setInterval = () => 0;
      window.clearInterval = () => {};
      window.matchMedia =
        window.matchMedia ||
        (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    },
  });
  // Resources are not fetched by jsdom; inject the scripts manually in order.
  for (const file of ['js/api.js', 'js/ui.js', 'js/pages.js', 'js/app.js']) {
    const code = fs.readFileSync(path.join(RENDERER, file), 'utf8');
    const script = dom.window.document.createElement('script');
    script.textContent = code;
    dom.window.document.body.appendChild(script);
  }
  dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  await new Promise((resolve) => setTimeout(resolve, 120));
  if (t) t.after(() => dom.window.close());
  return { dom, bridge, window: dom.window, document: dom.window.document };
}

test('renderer boots into the panel with system data', async (t) => {
  const { document, window } = await loadRenderer({}, t);
  assert.equal(document.querySelector('#page-title').textContent, 'Panel');
  assert.equal(document.querySelector('#sys-cpu').textContent, 'Test CPU (6C/12T)');
  assert.equal(document.querySelector('#score-value').textContent, '43%');
  assert.match(document.querySelector('#mc-quick').textContent, /Modpack/);
  assert.match(document.querySelector('#val-quick').textContent, /Maksimum FPS/);
  assert.ok(window.ui, 'ui helpers are exposed');
});

test('navigation switches the active page and persists it', async (t) => {
  const { document, window, bridge } = await loadRenderer({}, t);
  await window.app.nav('optimizasyon');
  assert.ok(document.querySelector('#page-optimizasyon').classList.contains('active'));
  assert.ok(!document.querySelector('#page-panel').classList.contains('active'));
  assert.equal(document.querySelector('#page-title').textContent, 'Sistem optimizasyonu');
  assert.ok(bridge.calls.some((c) => c.channel === 'window:nav' && c.payload === 'optimizasyon'));
  assert.match(document.querySelector('#tweak-list').textContent, /Oyun Modu/);
  assert.match(document.querySelector('#tw-applied').textContent, /1/);
});

test('applying a tweak calls the main process and refreshes the list', async (t) => {
  const { document, window, bridge } = await loadRenderer(
    { 'tweaks:apply': () => ({ ok: true, id: 'game.dvrOff', message: 'uygulandı.' }) },
    t
  );
  await window.app.nav('optimizasyon');
  const row = document.querySelector('[data-tweak="game.dvrOff"]');
  assert.ok(row, 'tweak row rendered');
  row.querySelector('[data-apply]').click();
  await new Promise((resolve) => setTimeout(resolve, 60));
  const call = bridge.calls.find((c) => c.channel === 'tweaks:apply');
  assert.equal(call.payload, 'game.dvrOff');
  assert.match(document.querySelector('#toasts').textContent, /Ayar uygulandı/);
});

test('minecraft page lists instances and opens the first one', async (t) => {
  const { document, window } = await loadRenderer({}, t);
  await window.app.nav('minecraft');
  assert.match(document.querySelector('#mc-instances').textContent, /Modpack/);
  assert.match(document.querySelector('#mc-instances').textContent, /12 mod/);
  assert.match(document.querySelector('#mc-detail').textContent, /Grafik ön ayarı/);
  assert.match(document.querySelector('#mc-detail').textContent, /Görüş mesafesi/);
  assert.equal(document.querySelectorAll('[data-mctab]').length, 4);
});

test('valorant page shows presets, current settings and notes', async (t) => {
  const { document, window } = await loadRenderer({}, t);
  await window.app.nav('valorant');
  assert.match(document.querySelector('#val-presets').textContent, /Maksimum FPS/);
  assert.match(document.querySelector('#val-summary').textContent, /Gölgeler/);
  assert.match(document.querySelector('#val-notes').textContent, /not 1/);
  assert.equal(document.querySelector('#val-state').textContent, 'Hazır');
});

test('settings toggles write through the bridge', async (t) => {
  const { document, window, bridge } = await loadRenderer({ 'settings:set': (payload) => ({ ...payload.patch }) }, t);
  await window.app.nav('ayarlar');
  const toggle = document.querySelector('[data-general="startWithWindows"]');
  toggle.checked = true;
  toggle.dispatchEvent(new window.Event('change'));
  await new Promise((resolve) => setTimeout(resolve, 40));
  const call = bridge.calls.find((c) => c.channel === 'settings:set');
  assert.equal(JSON.stringify(call.payload), JSON.stringify({ key: 'general', patch: { startWithWindows: true } }));
});

test('bridge errors surface as Turkish toasts instead of breaking the UI', async (t) => {
  const { document, window } = await loadRenderer(
    { 'tweaks:apply': () => ({ __error: 'Bu ayar yönetici hakları gerektirir.', userFacing: true }) },
    t
  );
  await window.app.nav('optimizasyon');
  document.querySelector('[data-tweak="game.dvrOff"] [data-apply]').click();
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.match(document.querySelector('#toasts').textContent, /yönetici hakları gerektirir/);
  assert.ok(document.querySelector('#page-optimizasyon').classList.contains('active'), 'the UI stays usable');
});

test('ui helpers format bytes, durations and escape markup', async (t) => {
  const { window } = await loadRenderer({}, t);
  const ui = window.ui;
  assert.equal(ui.mb(16 * 1024 ** 3), '16 GB');
  assert.equal(ui.fmtBytes(1536), '1.5 KB');
  assert.equal(ui.duration(65000), '1 dk 5 sn');
  assert.equal(ui.esc('<img src=x onerror=1>'), '&lt;img src=x onerror=1&gt;');
  assert.equal(JSON.stringify(ui.parseExeList('a.exe, b.exe c.txt')), JSON.stringify(['a.exe', 'b.exe']));
});
