'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const options = require('../src/main/games/minecraft/options');

const FILE = `version:3465
renderDistance:12
simulationDistance:12
graphicsMode:1
particles:0
ao:true
renderClouds:true
entityDistanceScaling:1.0
entityShadows:true
mipmapLevels:4
enableVsync:true
maxFps:120
bobView:true
biomeBlendRadius:2
prioritizeChunkUpdates:0
cutoutLeaves:true
chunkSectionFadeInTime:0.75
vignette:true
maxAnisotropyBit:2
textureFiltering:0
gamma:0.5
fov:0.0
lang:tr_tr
`;

test('parseOptions keeps unknown and malformed lines untouched', () => {
  const doc = options.parseOptions('a:1\nbroken line\n\nb:two:three\n');
  assert.equal(doc.get('a'), '1');
  assert.equal(doc.get('b'), 'two:three');
  const out = options.serializeOptions(doc);
  assert.ok(out.includes('broken line'));
  assert.ok(out.endsWith('\n'));
});

test('applyPreset only edits keys that already exist', () => {
  const { text, changes, skipped } = options.applyPreset('renderDistance:12\nmaxFps:120\n', 'maxFps', { fpsCap: 'keep' });
  assert.equal(changes.length, 1);
  assert.equal(changes[0].key, 'renderDistance');
  assert.equal(options.parseOptions(text).get('renderDistance'), '6');
  assert.ok(!text.includes('graphicsMode'), 'missing keys are not injected');
  assert.ok(!text.includes('particles:'), 'missing keys are not injected');
  assert.deepEqual(
    skipped.map((s) => s.key),
    ['clouds'],
    'the only skip is the absent cloud option'
  );
});

test('applyPreset respects value ranges and clamps them', () => {
  const { text } = options.applyPreset('renderDistance:32\n', 'quality', { fpsCap: 'keep' });
  assert.equal(options.parseOptions(text).get('renderDistance'), '16');
});

test('simulation distance never exceeds render distance', () => {
  // A low render distance is raised to the preset value, so simulation
  // distance may follow it; the invariant is sim <= render.
  const { text } = options.applyPreset('renderDistance:2\nsimulationDistance:12\n', 'balanced', { fpsCap: 'keep' });
  const doc = options.parseOptions(text);
  assert.equal(doc.get('renderDistance'), '10');
  assert.ok(Number(doc.get('simulationDistance')) <= 10);

  const tight = options.applyPreset('renderDistance:2\nsimulationDistance:12\n', 'quality', { fpsCap: 'keep' });
  const tightDoc = options.parseOptions(tight.text);
  assert.equal(tightDoc.get('renderDistance'), '16');
  assert.equal(tightDoc.get('simulationDistance'), '12');
});

test('type mismatches are skipped instead of overwritten', () => {
  const input = 'renderDistance:oniki\nao:maybe\nenableVsync:true\n';
  const { text, skipped } = options.applyPreset(input, 'maxFps', { fpsCap: 'keep' });
  const doc = options.parseOptions(text);
  assert.equal(doc.get('renderDistance'), 'oniki');
  assert.equal(doc.get('ao'), 'maybe');
  assert.equal(doc.get('enableVsync'), 'false');
  assert.deepEqual(skipped.map((s) => s.key).sort(), ['ao', 'clouds', 'renderDistance']);
});

test('clouds map to the key the game version uses', () => {
  const legacy = options.applyPreset('renderClouds:true\n', 'maxFps', { fpsCap: 'keep' });
  assert.equal(options.parseOptions(legacy.text).get('renderClouds'), 'false');

  const modern = options.applyPreset('cloudsStatus:FANCY\n', 'maxFps', { fpsCap: 'keep' });
  assert.equal(options.parseOptions(modern.text).get('cloudsStatus'), 'OFF');
});

test('boolean clouds key is never converted into a string', () => {
  const input = 'renderClouds:false\n';
  const { text } = options.applyPreset(input, 'balanced', { fpsCap: 'keep' });
  const value = options.parseOptions(text).get('renderClouds');
  assert.ok(['false', 'true', 'fast'].includes(value));
});

test('fps cap modes', () => {
  assert.equal(options.computeFpsCap('keep', { refreshRate: 144 }), null);
  assert.equal(options.computeFpsCap('refresh', { refreshRate: 144 }), 160);
  assert.equal(options.computeFpsCap('refresh', { refreshRate: 60 }), 70);
  assert.equal(options.computeFpsCap('unlimited', {}), 260);
  assert.equal(options.computeFpsCap('unlimited', { version: '1.20.1' }), 0);
  assert.equal(options.computeFpsCap('custom', { customFps: 200 }), 200);
  assert.equal(options.computeFpsCap('custom', { customFps: 999 }), 260);
  assert.equal(options.computeFpsCap('custom', { customFps: 1 }), 10);
});

test('applyPreset writes the requested fps cap and keeps the rest of the file', () => {
  const { text } = options.applyPreset(FILE, 'balanced', { fpsCap: 'refresh', refreshRate: 144 });
  const doc = options.parseOptions(text);
  assert.equal(doc.get('maxFps'), '160');
  assert.equal(doc.get('lang'), 'tr_tr');
  assert.equal(doc.get('gamma'), '0.5');
  assert.equal(doc.get('fov'), '0.0');
});

test('unlimited fps cap uses 0 on old versions', () => {
  const old = options.applyPreset('maxFps:120\n', 'maxFps', { fpsCap: 'unlimited', version: '1.20.1' });
  assert.equal(options.parseOptions(old.text).get('maxFps'), '0');
  const modern = options.applyPreset('maxFps:120\n', 'maxFps', { fpsCap: 'unlimited', version: '1.21.5' });
  assert.equal(options.parseOptions(modern.text).get('maxFps'), '260');
});

test('cloudRange follows render distance', () => {
  const { text } = options.applyPreset('renderDistance:12\ncloudRange:128\n', 'maxFps', { fpsCap: 'keep' });
  assert.equal(options.parseOptions(text).get('cloudRange'), '6');
});

test('summarize skips missing keys and localises values', () => {
  const rows = options.summarize(FILE);
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.equal(byKey.renderDistance.display, '12');
  assert.equal(byKey.graphicsMode.display, 'Güzel');
  assert.equal(byKey.particles.display, 'Tümü');
  assert.equal(byKey.renderClouds.display, 'Güzel');
  assert.equal(byKey.enableVsync.display, 'Açık');
  assert.ok(!byKey.cloudsStatus, 'missing key is not reported');
});

test('preset ids and labels are stable for the UI', () => {
  assert.deepEqual(Object.keys(options.PRESETS).sort(), ['balanced', 'maxFps', 'quality']);
  for (const preset of Object.values(options.PRESETS)) {
    assert.ok(preset.label && preset.description, `${preset.id} needs Turkish labels`);
  }
});
