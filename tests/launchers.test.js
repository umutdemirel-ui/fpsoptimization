'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const launchers = require('../src/main/games/minecraft/launchers');
const mods = require('../src/main/games/minecraft/mods');

test('parseVersionId understands the common version folder names', () => {
  assert.deepEqual(launchers.parseVersionId('1.20.1'), { loader: null, loaderVersion: null, gameVersion: '1.20.1' });
  assert.deepEqual(launchers.parseVersionId('1.20.1-forge-47.2.0'), { loader: 'forge', loaderVersion: '47.2.0', gameVersion: '1.20.1' });
  assert.deepEqual(launchers.parseVersionId('fabric-loader-0.16.9-1.21.1'), {
    loader: 'fabric',
    loaderVersion: '0.16.9',
    gameVersion: '1.21.1',
  });
  assert.deepEqual(launchers.parseVersionId('1.21.1-neoforge-21.1.72'), {
    loader: 'neoforge',
    loaderVersion: '21.1.72',
    gameVersion: '1.21.1',
  });
  assert.equal(launchers.parseVersionId('1.20.1-optifine-HD_U_I5').loader, 'optifine');
  assert.equal(launchers.parseVersionId('latest-release').gameVersion, null);
});

test('cleanVersion and normalizeLoader', () => {
  assert.equal(launchers.cleanVersion('1.20.1'), '1.20.1');
  assert.equal(launchers.cleanVersion('latest-snapshot'), null);
  assert.equal(launchers.cleanVersion('vanilla-1.19.4'), '1.19.4');
  assert.equal(launchers.normalizeLoader('Fabric'), 'fabric');
  assert.equal(launchers.normalizeLoader('neoforge'), 'neoforge');
  assert.equal(launchers.normalizeLoader('LiteLoader'), 'liteloader');
  assert.equal(launchers.normalizeLoader('something'), null);
});

test('every launcher definition has a stable id, label, process and root resolver', () => {
  const ids = new Set();
  for (const launcher of launchers.LAUNCHERS) {
    assert.ok(launcher.id, 'id');
    assert.ok(launcher.name, 'name');
    assert.ok(launcher.process, 'process');
    assert.equal(typeof launcher.root, 'function');
    assert.ok(!ids.has(launcher.id), `duplicate id ${launcher.id}`);
    ids.add(launcher.id);
  }
  assert.ok(launchers.getLauncher('prism'));
  assert.equal(launchers.getLauncher('nope'), null);
});

test('root resolvers produce absolute paths for the given profile folders', () => {
  const paths = {
    appData: 'C:\\Users\\Oyuncu\\AppData\\Roaming',
    localAppData: 'C:\\Users\\Oyuncu\\AppData\\Local',
    userProfile: 'C:\\Users\\Oyuncu',
    programData: 'C:\\ProgramData',
  };
  for (const launcher of launchers.LAUNCHERS) {
    const root = launcher.root(paths);
    assert.ok(root.startsWith('C:\\'), `${launcher.id} root should be absolute (${root})`);
  }
  assert.equal(launchers.getLauncher('prism').root(paths), 'C:\\Users\\Oyuncu\\AppData\\Roaming\\PrismLauncher\\instances');
});

test('mods are filtered by loader and game version', () => {
  const fabric = mods.applicableMods({ loader: 'fabric', gameVersion: '1.21.1' }).map((m) => m.slug);
  assert.ok(fabric.includes('sodium'));
  assert.ok(!fabric.includes('embeddium'), 'Forge-only mods are not offered for Fabric');

  const forge = mods.applicableMods({ loader: 'forge', gameVersion: '1.20.1' }).map((m) => m.slug);
  assert.ok(forge.includes('embeddium'));
  assert.ok(!forge.includes('sodium'));

  assert.deepEqual(mods.applicableMods({ loader: 'vanilla', gameVersion: '1.21.1' }), []);
  assert.deepEqual(mods.applicableMods({ loader: 'fabric', gameVersion: null }), []);
});

test('version bounds are respected per mod', () => {
  const legacy = mods.applicableMods({ loader: 'fabric', gameVersion: '1.16.5' }).map((m) => m.slug);
  assert.ok(legacy.includes('phosphor'), 'Phosphor is the 1.16.5 lighting mod');
  const modern = mods.applicableMods({ loader: 'fabric', gameVersion: '1.21.1' }).map((m) => m.slug);
  assert.ok(!modern.includes('phosphor'), 'Phosphor stops at 1.16.5');
  const oldForge = mods.applicableMods({ loader: 'forge', gameVersion: '1.19.2' }).map((m) => m.slug);
  assert.ok(oldForge.includes('rubidium'), 'Rubidium covers 1.16.5 - 1.19.2');
  assert.ok(!oldForge.includes('embeddium'), 'Embeddium starts at 1.20.1');
});

test('detectInstalled matches the mod file names used on disk', () => {
  const files = ['sodium-fabric-0.6.0+mc1.21.1.jar', 'fabric-api-0.110.0+1.21.1.jar', 'modmenu-11.0.3.jar'];
  const installed = mods.detectInstalled(['sodium', 'lithium', 'fabric-api'], files);
  assert.deepEqual([...installed], ['sodium']);
  assert.equal(mods.hasOptiFine(['OptiFine_1.20.1_HD_U_I5.jar']), true);
  assert.equal(mods.hasOptiFine(files), false);
});

test('performance mod entries are unique and point at a real download target', () => {
  const slugs = new Set();
  for (const mod of mods.PERF_MODS) {
    assert.ok(mod.slug && mod.name && mod.benefit, `${mod.slug} metadata`);
    assert.ok(Array.isArray(mod.loaders) && mod.loaders.length, `${mod.slug} loaders`);
    assert.ok(mod.fileMatch instanceof RegExp, `${mod.slug} fileMatch`);
    assert.ok(!slugs.has(mod.slug), `duplicate slug ${mod.slug}`);
    slugs.add(mod.slug);
  }
  assert.ok(mods.getMod('sodium'));
  assert.equal(mods.getMod('not-a-mod'), null);
});
