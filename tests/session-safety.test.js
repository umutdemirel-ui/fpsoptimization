'use strict';

/**
 * Regression tests for the safety net: whatever happens while a game session is
 * being applied, the machine must end up in a known state. These cover the two
 * ways the optimizer could previously leave temporary settings behind.
 */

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
const { TweakEngine } = require('../src/main/optimizer/engine');
const { SessionManager, NOTIFICATIONS } = require('../src/main/optimizer/session');

const GAME = { id: 'valorant', name: 'Valorant', kind: 'fps' };
const PROC = { pid: 6001, name: 'VALORANT-Win64-Shipping.exe' };

async function bootstrap(t, { snapshotFile } = {}) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'fpsopt-safety-'));
  t.after(async () => {
    await fsp.rm(root, { recursive: true, force: true }).catch(() => {});
  });
  const logger = new Logger({ file: path.join(root, 'logs', 'test.log') });
  await logger.init();
  const platform = createPlatform({ kind: 'sim', logger, simRoot: path.join(root, 'sim') });
  await platform.ready();
  const settings = new Settings({ file: path.join(root, 'settings.json'), logger });
  await settings.load();
  await settings.set('auto', {
    enabled: true,
    powerPlan: true,
    notificationsOff: true,
    priority: 'off',
    killBackground: false,
  });
  const journal = new Journal({ file: path.join(root, 'journal.json'), logger });
  await journal.ensure();
  const engine = new TweakEngine({ platform, journal, logger, getGpuTargets: async () => [] });
  const session = new SessionManager({
    platform,
    settings,
    logger,
    snapshotFile: snapshotFile || path.join(root, 'active-session.json'),
  });
  return { root, platform, settings, journal, engine, session };
}

const notifications = (platform) => platform.reg.read(NOTIFICATIONS.hive, NOTIFICATIONS.key, NOTIFICATIONS.name);

test('an unwritable snapshot never changes the power plan or notifications', async (t) => {
  // A directory in place of the snapshot file makes every snapshot write fail,
  // exactly like a full disk or a locked %APPDATA% folder would.
  const { root, platform, session } = await bootstrap(t);
  const brokenSnapshot = path.join(root, 'snapshot-is-a-directory');
  await fsp.mkdir(brokenSnapshot, { recursive: true });
  session.snapshotFile = brokenSnapshot;

  const planBefore = await platform.power.getActivePlan();
  const notificationsBefore = await notifications(platform);

  const state = await session.start(GAME, PROC);

  assert.equal(state.active, true, 'the session still runs for non-persistent actions');
  assert.deepEqual((await platform.power.getActivePlan()).guid, planBefore.guid, 'power plan was not touched');
  assert.equal((await notifications(platform)).value, notificationsBefore.value, 'notifications were not touched');
  assert.ok(state.problems.length >= 1, 'the failure is reported instead of being silent');
});

test('a failure after applying changes rolls them back and clears the session', async (t) => {
  const { root, platform, session } = await bootstrap(t);
  const planBefore = await platform.power.getActivePlan();
  const notificationsBefore = await notifications(platform);
  const snapshotFile = session.snapshotFile;

  // Anything that blows up while finishing the session (here the logger) must
  // not leave the machine on the temporary settings.
  session.logger = {
    success() {
      throw new Error('logger boom');
    },
    warn() {},
    error() {},
    info() {},
  };

  await assert.rejects(() => session.start(GAME, PROC), /logger boom/);

  assert.equal(session.getState().active, false);
  assert.deepEqual((await platform.power.getActivePlan()).guid, planBefore.guid, 'power plan restored');
  assert.equal((await notifications(platform)).value, notificationsBefore.value, 'notifications restored');
  assert.equal(await fsp.stat(snapshotFile).catch(() => null), null, 'stale snapshot removed');
  assert.ok(root);
});

test('the snapshot is on disk before the first change is applied', async (t) => {
  // If the process died right after the power plan changed, recovery needs the
  // previous value to already be persisted - not written afterwards.
  const { platform, session } = await bootstrap(t);
  const original = await platform.power.getActivePlan();
  const writes = [];
  const setActivePlan = platform.power.setActivePlan.bind(platform.power);
  platform.power.setActivePlan = async (guid) => {
    const onDisk = await fsp.readFile(session.snapshotFile, 'utf8').catch(() => null);
    writes.push({ guid, snapshot: onDisk ? JSON.parse(onDisk) : null });
    return setActivePlan(guid);
  };

  await session.start(GAME, PROC);

  assert.equal(writes.length, 1);
  assert.ok(writes[0].snapshot, 'a snapshot exists before the plan is switched');
  assert.equal(writes[0].snapshot.powerPlan.guid, original.guid, 'it contains the previous plan');
});

test('applying the power tweak twice keeps the users original plan', async (t) => {
  const { engine, platform } = await bootstrap(t);
  const original = await platform.power.getActivePlan();
  assert.notEqual(original.guid, PLANS.high);

  await engine.apply('power.highPerformance');
  assert.equal((await platform.power.getActivePlan()).guid, PLANS.high);

  // The user switches plans by hand while the tweak is applied, then re-applies.
  await platform.power.setActivePlan(PLANS.saver);
  await engine.apply('power.highPerformance');
  assert.equal((await platform.power.getActivePlan()).guid, PLANS.high);

  await engine.revert('power.highPerformance');
  assert.equal(
    (await platform.power.getActivePlan()).guid,
    original.guid,
    'revert returns to the plan from before the first apply, not the intermediate one'
  );
});

test('scoreFrom matches score so the dashboard can reuse one status sweep', async (t) => {
  const { engine } = await bootstrap(t);
  const empty = await engine.score();
  assert.deepEqual(empty, await engine.scoreFrom(await engine.statusAll()));

  await engine.apply('game.gameMode');
  await engine.apply('input.mouseAccelOff');
  assert.deepEqual(await engine.score(), await engine.scoreFrom(await engine.statusAll()));
});
