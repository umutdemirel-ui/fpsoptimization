'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fsp = require('node:fs/promises');

const { createPlatform } = require('../src/main/platform');
const { MinecraftService } = require('../src/main/games/minecraft');
const { BackupService } = require('../src/main/backup');

/**
 * Each launcher writes its JVM settings in a different format. These tests
 * build a minimal installation for every supported format and check that the
 * written file still parses with the launcher's own reader semantics.
 */

async function makeService(t) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'fpsopt-cfg-'));
  const platform = createPlatform({ kind: 'sim', simRoot: path.join(root, 'sim') });
  await platform.ready();
  const p = platform.paths();
  // Remove the simulated profiles so each test can install its own fixture.
  await fsp.rm(path.join(p.appData, 'PrismLauncher'), { recursive: true, force: true });
  await fsp.rm(path.join(p.appData, 'ModrinthApp'), { recursive: true, force: true });
  await fsp.rm(path.join(p.userProfile, 'curseforge'), { recursive: true, force: true });
  await fsp.rm(path.join(p.userProfile, 'ATLauncher'), { recursive: true, force: true });
  t.after(() => fsp.rm(root, { recursive: true, force: true }));
  const backup = new BackupService({ root: path.join(root, 'backups') });
  return { root, platform, paths: p, service: new MinecraftService({ platform, backup }), backup };
}

async function write(file, content, encoding = 'utf8') {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, content, encoding);
}

test('prism instance.cfg keeps its comments and gains memory fields', async (t) => {
  const { paths, service } = await makeService(t);
  const dir = path.join(paths.appData, 'PrismLauncher', 'instances', 'Pack');
  await write(
    path.join(dir, 'instance.cfg'),
    '[General]\r\n; launcher managed\r\nname=Pack\r\nInstanceType=OneSix\r\nOverrideMemory=false\r\nJvmArgs="-Dfoo=bar -Xmx2G"\r\n'
  );
  await write(path.join(dir, 'mmc-pack.json'), JSON.stringify({ components: [{ uid: 'net.minecraft', version: '1.21.1' }, { uid: 'net.fabricmc.fabric-loader', version: '0.16.9' }] }));
  await write(path.join(dir, '.minecraft', 'options.txt'), 'maxFps:120\n');

  const scan = await service.scan();
  const inst = scan.instances.find((i) => i.name === 'Pack');
  assert.equal(inst.launcherId, 'prism');
  assert.equal(inst.loader, 'fabric');
  assert.equal(inst.gameVersion, '1.21.1');
  assert.equal(inst.jvm.ramMb, null, 'memory override was disabled');

  await service.applyJvm(inst.id, { ramMb: 5120, gc: true });
  const text = await fsp.readFile(path.join(dir, 'instance.cfg'), 'utf8');
  assert.match(text, /; launcher managed/);
  assert.match(text, /OverrideMemory=true/);
  assert.match(text, /MinMemAlloc=5120/);
  assert.match(text, /MaxMemAlloc=5120/);
  assert.match(text, /OverrideJavaArgs=true/);
  assert.match(text, /JvmArgs="[^"]*UseG1GC[^"]*"/);
  assert.match(text, /-Dfoo=bar/, 'custom arguments survive');
  assert.ok(!/-Xmx2G/.test(text), 'the old heap flag is replaced');
});

test('curseforge minecraftinstance.json keeps its BOM and JSON shape', async (t) => {
  const { paths, service } = await makeService(t);
  const dir = path.join(paths.userProfile, 'curseforge', 'minecraft', 'Instances', 'Better MC');
  const BOM = '\uFEFF';
  await write(
    path.join(dir, 'minecraftinstance.json'),
    BOM +
      JSON.stringify({
        name: 'Better MC',
        allocatedMemory: 4096,
        isMemoryOverride: false,
        javaArgsOverride: '-Dcustom=1',
        modLoader: { primaryLoader: { name: 'fabric', version: '0.16.9' } },
        gameVersion: '1.20.1',
      })
  );
  await write(path.join(dir, 'options.txt'), 'maxFps:120\n');

  const scan = await service.scan();
  const inst = scan.instances.find((i) => i.launcherId === 'curseforge');
  assert.ok(inst, 'instance is detected from a BOM-prefixed file');
  await service.applyJvm(inst.id, { ramMb: 6144, gc: true });

  const raw = await fsp.readFile(path.join(dir, 'minecraftinstance.json'));
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM is preserved');
  const data = JSON.parse(raw.subarray(3).toString('utf8'));
  assert.equal(data.allocatedMemory, 6144);
  assert.equal(data.isMemoryOverride, true);
  assert.match(data.javaArgsOverride, /UseG1GC/);
  assert.match(data.javaArgsOverride, /-Dcustom=1/);
  assert.equal(data.name, 'Better MC', 'unrelated fields survive');
});

test('modrinth profile.json updates memory and extra arguments', async (t) => {
  const { paths, service } = await makeService(t);
  const dir = path.join(paths.appData, 'ModrinthApp', 'profiles', 'Fabric 1.21.1');
  await write(
    path.join(dir, 'profile.json'),
    JSON.stringify({
      name: 'Fabric 1.21.1',
      game_version: '1.21.1',
      loader: 'fabric',
      loader_version: '0.16.9',
      memory: { minimum: 1024, maximum: 2048 },
      java: { extra_arguments: ['-Dfoo=1', '-Xmx2G'] },
    })
  );
  await write(path.join(dir, 'options.txt'), 'maxFps:120\n');

  const scan = await service.scan();
  const inst = scan.instances.find((i) => i.launcherId === 'modrinth');
  assert.equal(inst.jvm.ramMb, 2048);
  await service.applyJvm(inst.id, { ramMb: 8192, gc: true });

  const data = JSON.parse(await fsp.readFile(path.join(dir, 'profile.json'), 'utf8'));
  assert.deepEqual(data.memory, { minimum: 8192, maximum: 8192 });
  assert.ok(data.java.extra_arguments.includes('-Dfoo=1'));
  assert.ok(data.java.extra_arguments.includes('-XX:+UseG1GC'));
  assert.ok(!data.java.extra_arguments.some((a) => a.startsWith('-Xmx')), 'heap size stays in the memory fields');
  assert.equal(data.loader_version, '0.16.9');
});

test('official launcher_profiles.json keeps profiles and only touches javaArgs', async (t) => {
  const { paths, service } = await makeService(t);
  const file = path.join(paths.appData, '.minecraft', 'launcher_profiles.json');
  await write(
    file,
    JSON.stringify({
      profiles: {
        '1.20.1': { name: 'Vanilya', lastVersionId: '1.20.1', javaArgs: '-Xmx2G' },
        forge: { name: 'Forge', lastVersionId: '1.20.1-forge-47.2.0', javaArgs: '-Xmx4G', gameDir: 'C:\\instances\\forge' },
      },
      settings: { enableSnapshots: false },
    })
  );
  const scan = await service.scan();
  const inst = scan.instances.find((i) => i.id.startsWith('official:'));
  assert.ok(inst);
  await service.applyJvm(inst.id, { ramMb: 3072, gc: false });

  const data = JSON.parse(await fsp.readFile(file, 'utf8'));
  assert.ok(data.settings, 'unrelated top-level keys survive');
  assert.ok(data.profiles['1.20.1']);
  assert.ok(data.profiles.forge, 'other profiles are untouched');
  const args = data.profiles['1.20.1'].javaArgs;
  assert.match(args, /-Xmx3072M/);
  assert.ok(!args.includes('UseG1GC'), 'gc flags are optional');
});

test('atlauncher instance.json uses the launcher memory field', async (t) => {
  const { paths, service } = await makeService(t);
  const dir = path.join(paths.userProfile, 'ATLauncher', 'instances', 'Vanilla');
  await write(
    path.join(dir, 'instance.json'),
    JSON.stringify({
      name: 'Vanilla',
      id: 'vanilla-1.21.1',
      launcher: { maximumMemory: 2048, minimumMemory: 512, javaArguments: '-Dfoo=1' },
      minecraftVersion: '1.21.1',
    })
  );
  await write(path.join(dir, 'options.txt'), 'maxFps:120\n');
  const scan = await service.scan();
  const inst = scan.instances.find((i) => i.launcherId === 'atlauncher');
  assert.ok(inst);
  await service.applyJvm(inst.id, { ramMb: 4096, gc: true });
  const data = JSON.parse(await fsp.readFile(path.join(dir, 'instance.json'), 'utf8'));
  assert.equal(data.launcher.maximumMemory, 4096);
  assert.equal(data.launcher.minimumMemory, 4096);
  assert.match(data.launcher.javaArguments, /UseG1GC/);
  assert.equal(data.minecraftVersion, '1.21.1');
});

test('unknown launcher fields do not break the scan', async (t) => {
  const { paths, service } = await makeService(t);
  const dir = path.join(paths.appData, 'PrismLauncher', 'instances', 'Broken');
  await write(path.join(dir, 'instance.cfg'), '[General]\nInstanceType=OneSix\n');
  await write(path.join(dir, 'mmc-pack.json'), 'not json at all');
  const scan = await service.scan();
  const inst = scan.instances.find((i) => i.name === 'Broken');
  assert.ok(inst, 'a broken pack file still yields a listed instance');
  assert.equal(inst.gameVersion, null);
  assert.equal((await service.modPlan(inst.id)).available, false);
});
