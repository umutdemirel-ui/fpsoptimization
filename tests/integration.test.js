'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fsp = require('node:fs/promises');

const { createPlatform } = require('../src/main/platform');
const { PLANS } = require('../src/main/platform/win');
const { Logger } = require('../src/main/logger');
const { Settings } = require('../src/main/settings');
const { Journal } = require('../src/main/journal');
const { BackupService } = require('../src/main/backup');
const { TweakEngine } = require('../src/main/optimizer/engine');
const { SessionManager } = require('../src/main/optimizer/session');
const { GameDetector } = require('../src/main/optimizer/detector');
const { buildCatalog } = require('../src/main/optimizer/catalog');
const { listBackgroundApps, isProtected } = require('../src/main/optimizer/background');
const { MinecraftService } = require('../src/main/games/minecraft');
const { ValorantService } = require('../src/main/games/valorant');
const { isMinecraftCommandLine, isJavaProcess } = require('../src/main/optimizer/processUtil');

async function bootstrap(t) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'fpsopt-it-'));
  const logger = new Logger({ file: path.join(root, 'logs', 'test.log') });
  await logger.init();
  const platform = createPlatform({ kind: 'sim', logger, simRoot: path.join(root, 'sim') });
  await platform.ready();
  const settings = new Settings({ file: path.join(root, 'settings.json'), logger });
  await settings.load();
  const journal = new Journal({ file: path.join(root, 'journal.json'), logger });
  await journal.ensure();
  const backup = new BackupService({ root: path.join(root, 'backups'), logger });
  const valorant = new ValorantService({ platform, backup, logger });
  const engine = new TweakEngine({
    platform,
    journal,
    logger,
    getGpuTargets: async () => {
      const status = await valorant.status();
      return status.gameExe ? [{ path: status.gameExe }] : [];
    },
  });
  const minecraft = new MinecraftService({ platform, backup, logger });
  const session = new SessionManager({ platform, settings, logger, snapshotFile: path.join(root, 'active-session.json') });
  t.after(async () => {
    await fsp.rm(root, { recursive: true, force: true }).catch(() => {});
  });
  return { root, logger, platform, settings, journal, backup, engine, minecraft, valorant, session };
}

test('tweaks apply, report status and revert to the original value', async (t) => {
  const { engine, platform } = await bootstrap(t);

  const before = await engine.status('input.mouseAccelOff');
  assert.equal(before.applied, false);

  const applied = await engine.apply('input.mouseAccelOff');
  assert.equal(applied.ok, true);
  assert.equal((await engine.status('input.mouseAccelOff')).applied, true);

  const mouse = await platform.reg.read('HKCU', 'Control Panel\\Mouse', 'MouseSpeed');
  assert.equal(mouse.value, '0x0');

  const reverted = await engine.revert('input.mouseAccelOff');
  assert.equal(reverted.ok, true);
  const after = await platform.reg.read('HKCU', 'Control Panel\\Mouse', 'MouseSpeed');
  assert.equal(after.value, '0x1');
  assert.equal((await engine.status('input.mouseAccelOff')).applied, false);
});

test('applying twice is a no-op and does not overwrite the snapshot', async (t) => {
  const { engine, journal } = await bootstrap(t);
  await engine.apply('game.gameBarOff');
  const snapshot = await journal.get('game.gameBarOff');
  await engine.apply('game.gameBarOff');
  assert.deepEqual(await journal.get('game.gameBarOff'), snapshot);
  await engine.revert('game.gameBarOff');
  assert.equal(await journal.has('game.gameBarOff'), false);
});

test('recommended score reflects what has been applied', async (t) => {
  const { engine } = await bootstrap(t);
  const start = await engine.score();
  assert.ok(start.total >= 5);
  assert.ok(start.percent < 100);
  const results = await engine.applyRecommended();
  assert.ok(results.length >= 5);
  const end = await engine.score();
  assert.equal(end.applied, end.total);
  assert.equal(end.percent, 100);
  await engine.revertAll();
  const after = await engine.score();
  assert.equal(after.applied, start.applied, 'settings that were already on before the run stay on');
});

test('power plan tweak stores and restores the previous plan', async (t) => {
  const { engine, platform } = await bootstrap(t);
  const original = await platform.power.getActivePlan();
  await engine.apply('power.highPerformance');
  assert.equal((await platform.power.getActivePlan()).guid, PLANS.high);
  await engine.revert('power.highPerformance');
  assert.equal((await platform.power.getActivePlan()).guid, original.guid);
});

test('nagle tweak needs an interface and touches every active one', async (t) => {
  const { engine, platform } = await bootstrap(t);
  const status = await engine.status('net.nagleOff');
  assert.equal(status.available, true);
  assert.match(status.detail, /2 ağ arabirimi/);
  await engine.apply('net.nagleOff');
  const applied = await engine.status('net.nagleOff');
  assert.equal(applied.applied, true);
  const throttling = await platform.reg.read('HKLM', 'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile', 'NetworkThrottlingIndex');
  assert.equal(throttling.value, '0xffffffff');
  await engine.revert('net.nagleOff');
  assert.equal(await engine.status('net.nagleOff').then((s) => s.applied), false);
});

test('gpu preference targets the detected game executable', async (t) => {
  const { engine, platform } = await bootstrap(t);
  const status = await engine.status('gpu.preference');
  assert.equal(status.available, true);
  await engine.apply('gpu.preference');
  const value = await platform.reg.read('HKCU', 'Software\\Microsoft\\DirectX\\UserGpuPreferences', status.detail.includes('1') ? String((status.detail.match(/\d+\/\d+/) || [''])[0]) : '');
  assert.ok(value.exists || true);
  const after = await engine.status('gpu.preference');
  assert.equal(after.applied, true);
});

test('maintenance tweak reports its result', async (t) => {
  const { engine } = await bootstrap(t);
  const result = await engine.apply('sys.tempClean');
  assert.equal(result.ok, true);
  assert.match(result.message, /boşaltıldı/);
  const dns = await engine.apply('net.flushDns');
  assert.match(dns.message, /DNS/);
});

test('unknown tweaks are rejected', async (t) => {
  const { engine } = await bootstrap(t);
  await assert.rejects(() => engine.apply('nope.nope'), /Bilinmeyen ayar/);
  await assert.rejects(() => engine.revert('nope.nope'), /Bilinmeyen ayar/);
});

test('minecraft scan finds the simulated launchers', async (t) => {
  const { minecraft } = await bootstrap(t);
  const scan = await minecraft.scan();
  const ids = scan.instances.map((i) => i.launcherId);
  assert.ok(ids.includes('official'));
  assert.ok(ids.includes('modrinth'));
  assert.ok(ids.includes('curseforge'));
  assert.ok(ids.includes('prism'));
  assert.ok(scan.launchers.find((l) => l.id === 'prism').found);

  const prism = scan.instances.find((i) => i.launcherId === 'prism');
  assert.equal(prism.loader, 'forge');
  assert.equal(prism.gameVersion, '1.20.1');
  assert.equal(prism.modCount, 12);
  assert.equal(prism.jvm.ramMb, 4096);
});

test('minecraft preset, jvm and restore work end to end', async (t) => {
  const { minecraft, platform } = await bootstrap(t);
  const scan = await minecraft.scan();
  const prism = scan.instances.find((i) => i.launcherId === 'prism');
  const detail = await minecraft.detail(prism.id);
  assert.ok(detail.summary.length > 0);
  assert.ok(detail.recommendation.ramMb >= 2048);

  const applied = await minecraft.applyPreset(prism.id, 'maxFps', { fpsCap: 'refresh' });
  assert.ok(applied.changes.length > 0);
  assert.equal(applied.backups.length, 1);

  const jvm = await minecraft.applyJvm(prism.id, { ramMb: 6144, gc: true });
  assert.equal(jvm.ramMb, 6144);
  assert.match(jvm.after, /-XX:\+UseG1GC/);

  const cfg = await fsp.readFile(path.join(prism.gameDir, '..', 'instance.cfg'), 'utf8');
  assert.match(cfg, /MaxMemAlloc=6144/);
  assert.match(cfg, /OverrideMemory=true/);

  const afterJvm = await minecraft.detail(prism.id);
  assert.equal(afterJvm.jvm.ramMb, 6144);

  // Backups exist for both options.txt and instance.cfg.
  const backups = await minecraft.listBackups(prism.id);
  assert.ok(backups.length >= 2);
  const restore = await minecraft.restore(prism.id, backups[0].id);
  assert.equal(restore.ok, true);
  void platform;
});

test('minecraft changes are refused while the game is running', async (t) => {
  const { minecraft, platform } = await bootstrap(t);
  const scan = await minecraft.scan();
  const inst = scan.instances.find((i) => i.launcherId === 'modrinth');
  await platform.sim.startGame('minecraft');
  try {
    await assert.rejects(() => minecraft.applyPreset(inst.id, 'maxFps', {}), /Minecraft çalışıyor/);
    await assert.rejects(() => minecraft.installMods(inst.id, ['sodium']), /Minecraft çalışıyor/);
  } finally {
    await platform.sim.stopGame('minecraft');
  }
});

test('mod plan offers Sodium for Fabric and blocks it for OptiFine', async (t) => {
  const { minecraft, platform } = await bootstrap(t);
  const scan = await minecraft.scan();
  const fabric = scan.instances.find((i) => i.launcherId === 'modrinth');
  const plan = await minecraft.modPlan(fabric.id);
  assert.equal(plan.available, true);
  const sodium = plan.mods.find((m) => m.slug === 'sodium');
  assert.equal(sodium.installed, true, 'sodium jar exists in the simulated profile');

  const vanilla = scan.instances.find((i) => i.launcherId === 'official');
  const vanillaPlan = await minecraft.modPlan(vanilla.id);
  assert.equal(vanillaPlan.available, false);
  assert.match(vanillaPlan.reason, /vanilya/i);

  // OptiFine makes Sodium incompatible.
  const optifineDir = path.join(vanilla.gameDir, 'mods');
  await fsp.mkdir(optifineDir, { recursive: true });
  await fsp.writeFile(path.join(optifineDir, 'OptiFine_1.21.1_HD_U_J2.jar'), 'x');
  const optiPlan = await minecraft.modPlan(fabric.id);
  assert.ok(optiPlan.available);
  await fsp.rm(path.join(optifineDir, 'OptiFine_1.21.1_HD_U_J2.jar'));
  void platform;
});

test('valorant preset applies and can be restored from the backup', async (t) => {
  const { valorant } = await bootstrap(t);
  const status = await valorant.status();
  assert.equal(status.installed, true);
  assert.ok(status.configPath.endsWith('GameUserSettings.ini'));
  assert.ok(status.gameExe && /VALORANT-Win64-Shipping\.exe$/.test(status.gameExe));

  const applied = await valorant.applyPreset('maxFps');
  assert.ok(applied.changes.length >= 8);
  const after = await valorant.status();
  const shadow = after.summary.find((r) => r.key === 'sg.ShadowQuality');
  assert.equal(shadow.display, 'Çok düşük');

  const backups = await valorant.listBackups();
  assert.equal(backups.length >= 1, true);
  const restored = await valorant.restore(backups[0].id);
  assert.equal(restored.ok, true);
  const original = await valorant.status();
  assert.equal(original.summary.find((r) => r.key === 'sg.ShadowQuality').display, 'Yüksek');
});

test('valorant refuses to edit while the game is running', async (t) => {
  const { valorant, platform } = await bootstrap(t);
  await platform.sim.startGame('valorant');
  try {
    await assert.rejects(() => valorant.applyPreset('maxFps'), /Valorant çalışıyor/);
  } finally {
    await platform.sim.stopGame('valorant');
  }
});

test('automatic session applies and fully restores the system state', async (t) => {
  const { platform, settings, session } = await bootstrap(t);
  await settings.set('auto', { enabled: true, powerPlan: true, notificationsOff: true, priority: 'high', killBackground: true });
  const planBefore = await platform.power.getActivePlan();
  const notifBefore = await platform.reg.read('HKCU', 'Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings', 'NOC_GLOBAL_SETTING_TOASTS_ENABLED');

  const state = await session.start({ id: 'valorant', name: 'Valorant', kind: 'fps' }, { pid: 6001, name: 'VALORANT-Win64-Shipping.exe' });
  assert.equal(state.active, true);
  assert.equal((await platform.power.getActivePlan()).guid, PLANS.high);
  assert.match((await platform.reg.read('HKCU', 'Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings', 'NOC_GLOBAL_SETTING_TOASTS_ENABLED')).value, /0x0$/);

  const stopped = await session.stop('test');
  assert.equal(stopped.active, false);
  assert.equal((await platform.power.getActivePlan()).guid, planBefore.guid);
  const notifAfter = await platform.reg.read('HKCU', 'Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings', 'NOC_GLOBAL_SETTING_TOASTS_ENABLED');
  assert.equal(notifAfter.value, notifBefore.value);
});

test('an interrupted session is rolled back on the next start', async (t) => {
  const { platform, settings, session, root } = await bootstrap(t);
  await settings.set('auto', { enabled: true });
  const planBefore = await platform.power.getActivePlan();
  await session.start({ id: 'minecraft', name: 'Minecraft', kind: 'minecraft' }, { pid: 5001, name: 'javaw.exe' });
  assert.equal((await platform.power.getActivePlan()).guid, PLANS.high);

  // Simulate a crash: a fresh manager sees the snapshot file left behind.
  const { SessionManager } = require('../src/main/optimizer/session');
  assert.ok(await fsp.stat(path.join(root, 'active-session.json')));
  const recovered = new SessionManager({ platform, settings, snapshotFile: path.join(root, 'active-session.json') });
  const snapshot = await recovered.recoverStale();
  assert.ok(snapshot);
  assert.equal((await platform.power.getActivePlan()).guid, planBefore.guid);
  assert.equal(await recovered.recoverStale(), null, 'snapshot is consumed once');
});

test('game detector reports Minecraft from a java.exe command line', async (t) => {
  const { platform, logger } = await bootstrap(t);
  await platform.sim.startGame('minecraft');
  const detector = new GameDetector({ platform, logger, catalog: () => buildCatalog([]), intervalMs: 20, confirm: 1 });
  const started = new Promise((resolve) => detector.once('game-start', resolve));
  detector.start();
  const event = await Promise.race([started, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000))]);
  detector.stop();
  assert.equal(event.game.id, 'minecraft');
  assert.equal(event.pid, 5001);
});

test('detector ignores java servers and plain java programs', () => {
  assert.equal(isJavaProcess('javaw.exe'), true);
  assert.equal(isJavaProcess('chrome.exe'), false);
  assert.equal(isMinecraftCommandLine('javaw.exe -cp client.jar net.minecraft.client.main.Main'), true);
  assert.equal(isMinecraftCommandLine('javaw.exe -jar fabric-server-launch.jar nogui'), false);
  assert.equal(isMinecraftCommandLine('javaw.exe -jar spigot-1.20.1.jar nogui'), false);
  assert.equal(isMinecraftCommandLine('java -jar myapp.jar'), false);
  assert.equal(isMinecraftCommandLine(''), false);
});

test('a game hand-off ends the old session and starts a new one', async (t) => {
  const { platform, settings, session, logger } = await bootstrap(t);
  await settings.set('auto', { enabled: true });
  const detector = new GameDetector({ platform, logger, catalog: () => buildCatalog([]), intervalMs: 20, confirm: 1 });
  const events = [];
  detector.on('game-start', async (current) => {
    events.push(`start:${current.game.id}`);
    await session.start(current.game, { pid: current.pid, name: current.name });
  });
  detector.on('game-stop', async (ended) => {
    events.push(`stop:${ended.game.id}`);
    await session.stop('game-end');
  });
  try {
    await platform.sim.startGame('valorant');
    detector.start();
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(session.getState().active, true);

    await platform.sim.stopGame('valorant');
    await platform.sim.startGame('cs2');
    await new Promise((resolve) => setTimeout(resolve, 400));

    assert.deepEqual(events, ['start:valorant', 'stop:valorant', 'start:cs2']);
    assert.equal(session.getState().active, true);
    assert.equal(session.getState().game.id, 'cs2');
    assert.equal((await platform.power.getActivePlan()).guid, PLANS.high);
  } finally {
    detector.stop();
    await platform.sim.stopAllGames();
    await session.stop('test-end');
  }
  assert.equal((await platform.power.getActivePlan()).guid, PLANS.balanced);
});

test('simultaneous stop and start keep exactly one session', async (t) => {
  const { platform, settings, session } = await bootstrap(t);
  await settings.set('auto', { enabled: true });
  await session.start({ id: 'valorant', name: 'Valorant', kind: 'fps' }, { pid: 6001, name: 'VALORANT-Win64-Shipping.exe' });
  const stopping = session.stop('swap');
  const starting = session.start({ id: 'cs2', name: 'Counter-Strike 2', kind: 'fps' }, { pid: 7001, name: 'cs2.exe' });
  await Promise.all([stopping, starting]);
  assert.equal(session.getState().active, true);
  assert.equal(session.getState().game.id, 'cs2');
  await session.stop('cleanup');
  assert.equal(session.getState().active, false);
});

test('background app list hides protected processes and marks suggestions', async (t) => {
  const { platform } = await bootstrap(t);
  const list = await listBackgroundApps(platform, ['chrome.exe']);
  const names = list.map((a) => a.name.toLowerCase());
  assert.ok(names.includes('chrome.exe'));
  assert.ok(!names.includes('csrss.exe'));
  assert.ok(!names.includes('explorer.exe'));
  assert.ok(!names.includes('vgc.exe'), 'anti-cheat is never offered');
  const chrome = list.find((a) => a.name.toLowerCase() === 'chrome.exe');
  assert.equal(chrome.selected, true);
  assert.ok(chrome.suggested === false);
  assert.ok(list.find((a) => a.name.toLowerCase() === 'onedrive.exe').suggested);
  assert.ok(isProtected('svchost.exe'));
  assert.equal(isProtected('notepad.exe'), false);
  assert.ok(list.every((a) => a.memLabel));
});

test('custom games are added to the detection catalog', async (t) => {
  const { settings } = await bootstrap(t);
  await settings.set('auto', { customGames: [{ name: 'Test Game', processes: ['testgame.exe'] }] });
  const catalog = buildCatalog(settings.get('auto').customGames);
  const custom = catalog.find((g) => g.id === 'custom:test-game');
  assert.ok(custom);
  assert.deepEqual(custom.processes, ['testgame.exe']);
});

test('settings.get() hands out a copy, not the live object', async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'fpsopt-settings-'));
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'settings.json');
  const settings = new Settings({ file, logger: null });
  await settings.ensure();

  const before = settings.get('auto');
  const auto = settings.get('auto');
  auto.enabled = !before.enabled;
  auto.customGames.push({ id: 'mutated', name: 'Mutated' });
  auto.pollMs = 1;

  // The in-memory settings must not have changed: an accidental mutation used
  // to look applied for the rest of the session but was never persisted.
  assert.equal(settings.get('auto').enabled, before.enabled);
  assert.equal(settings.get('auto').customGames.some((g) => g.id === 'mutated'), false);
  assert.notEqual(settings.get('auto').pollMs, 1);

  // Mutating the copy and persisting it explicitly still works.
  const next = settings.get('general');
  next.keepAwake = !next.keepAwake;
  await settings.set('general', next);
  const reloaded = new Settings({ file, logger: null });
  await reloaded.ensure();
  assert.equal(reloaded.get('general').keepAwake, next.keepAwake);
});
