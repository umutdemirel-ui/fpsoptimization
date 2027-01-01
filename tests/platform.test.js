'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createPlatform, detectPlatformKind } = require('../src/main/platform');
const { PLANS } = require('../src/main/platform/win');

/**
 * The simulated platform mirrors the real Windows backend contract, so the
 * same tests document what win.js must provide.
 */
const REQUIRED_METHODS = [
  'ready',
  'paths',
  'getSysInfo',
  'getMemoryTotal',
  'getRefreshRate',
  'findJava',
  'isAdmin',
  'relaunchElevated',
  'createRestorePoint',
  'cleanTemp',
  'flushDns',
];

test('sim platform exposes the whole backend contract', async () => {
  const p = createPlatform({ kind: 'sim', simRoot: '/tmp/fpsopt-platform-test' });
  for (const name of REQUIRED_METHODS) {
    assert.equal(typeof p[name], 'function', `platform.${name}`);
  }
  for (const group of ['reg', 'power', 'processes']) {
    assert.ok(p[group], `platform.${group}`);
    for (const method of Object.keys(p[group])) {
      assert.equal(typeof p[group][method], 'function', `platform.${group}.${method}`);
    }
  }
  await p.ready();
  const sys = await p.getSysInfo();
  assert.ok(sys.cpu.cores > 0 && sys.cpu.threads >= sys.cpu.cores);
  assert.ok(sys.memory.totalBytes > 0);
  assert.ok(Array.isArray(sys.gpu) && sys.gpu.length > 0);
  assert.ok(sys.displays[0].refreshRate > 0);
  assert.ok(sys.powerPlan.guid);
});

test('registry read/write/remove round trip with typed values', async () => {
  const p = createPlatform({ kind: 'sim', simRoot: '/tmp/fpsopt-platform-test' });
  await p.ready();
  const missing = await p.reg.read('HKCU', 'Software\\FpsOptTest', 'Value');
  assert.equal(missing.exists, false);

  await p.reg.write('HKCU', 'Software\\FpsOptTest', 'Value', 'REG_DWORD', 1);
  const dword = await p.reg.read('HKCU', 'Software\\FpsOptTest', 'Value');
  assert.equal(dword.exists, true);
  assert.equal(dword.type, 'REG_DWORD');
  assert.match(dword.value, /^0x/);

  await p.reg.write('HKCU', 'Software\\FpsOptTest', 'Text', 'REG_SZ', 'merhaba');
  assert.equal((await p.reg.read('HKCU', 'Software\\FpsOptTest', 'Text')).value, 'merhaba');

  assert.equal(await p.reg.remove('HKCU', 'Software\\FpsOptTest', 'Value'), true);
  assert.equal((await p.reg.read('HKCU', 'Software\\FpsOptTest', 'Value')).exists, false);
  assert.equal(await p.reg.remove('HKCU', 'Software\\FpsOptTest', 'Value'), false);
});

test('power plans can be switched and the previous plan restored', async () => {
  const p = createPlatform({ kind: 'sim', simRoot: '/tmp/fpsopt-platform-test' });
  await p.ready();
  const before = await p.power.getActivePlan();
  assert.notEqual(before.guid, PLANS.high);
  await p.power.setActivePlan(PLANS.high);
  assert.equal((await p.power.getActivePlan()).guid, PLANS.high);
  await p.power.setActivePlan(before.guid);
  assert.equal((await p.power.getActivePlan()).guid, before.guid);
  await assert.rejects(() => p.power.setActivePlan('not-a-plan'));
});

test('usb suspend settings are stored per power scheme', async () => {
  const p = createPlatform({ kind: 'sim', simRoot: '/tmp/fpsopt-platform-test' });
  await p.ready();
  const scheme = (await p.power.getActivePlan()).guid;
  await p.power.setUsbSuspend(scheme, 0, 0);
  assert.deepEqual(await p.power.getUsbSuspend(scheme), { ac: 0, dc: 0 });
});

test('simulated games appear in and disappear from the process list', async () => {
  const p = createPlatform({ kind: 'sim', simRoot: '/tmp/fpsopt-platform-test' });
  await p.ready();
  await p.sim.stopAllGames();
  const idle = await p.processes.list();
  assert.ok(!idle.some((proc) => proc.pid === 5001));

  await p.sim.startGame('minecraft');
  const running = await p.processes.list();
  const javaProc = running.find((proc) => proc.pid === 5001);
  assert.ok(javaProc);
  assert.equal(javaProc.name, 'javaw.exe');
  const details = await p.processes.details([javaProc.pid]);
  assert.match(details[0].commandLine, /--version 1\.21\.1/);

  await p.sim.stopGame('minecraft');
  const after = await p.processes.list();
  assert.ok(!after.some((proc) => proc.pid === 5001));
});

test('priority and kill report per-process results', async () => {
  const p = createPlatform({ kind: 'sim', simRoot: '/tmp/fpsopt-platform-test' });
  await p.ready();
  await p.sim.startGame('valorant');
  assert.deepEqual(await p.processes.setPriority(6001, 'high'), { ok: true, method: 'sim' });
  const killed = await p.processes.kill([6000, 999999]);
  assert.equal(killed[0].ok, true);
  assert.equal(killed[1].ok, false);
});

test('maintenance actions are no-ops that still report a result', async () => {
  const p = createPlatform({ kind: 'sim', simRoot: '/tmp/fpsopt-platform-test' });
  await p.ready();
  const temp = await p.cleanTemp();
  assert.ok(temp.freedBytes > 0);
  assert.equal(await p.flushDns(), true);
  const rp = await p.createRestorePoint();
  assert.equal(rp.ok, true);
  const java = await p.findJava();
  assert.ok(java.length > 0 && /java\.exe$/.test(java[0].path));
});

test('non windows hosts fall back to the simulation platform', async () => {
  const p = createPlatform({ kind: 'auto' });
  assert.equal(p.kind, 'sim');
  assert.equal(p.label, 'Simülasyon');
});

test('demo mode is selectable without shell specific syntax', () => {
  // `FPSOPT_DEMO=1 electron .` is bash syntax; npm scripts on Windows run
  // through cmd.exe, so the flag is the portable way to ask for the demo.
  assert.equal(detectPlatformKind({ platform: 'win32', env: {}, argv: ['electron', '.'] }), 'win');
  assert.equal(detectPlatformKind({ platform: 'win32', env: {}, argv: ['electron', '.', '--demo'] }), 'sim');
  assert.equal(detectPlatformKind({ platform: 'win32', env: { FPSOPT_DEMO: '1' }, argv: [] }), 'sim');
  assert.equal(detectPlatformKind({ platform: 'linux', env: {}, argv: [] }), 'sim');
  assert.equal(detectPlatformKind({ platform: 'darwin', env: {}, argv: [] }), 'sim');
  // Unrelated flags must not switch the mode.
  assert.equal(detectPlatformKind({ platform: 'win32', env: {}, argv: ['electron', '.', '--inspect'] }), 'win');
});
