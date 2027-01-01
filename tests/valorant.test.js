'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const valorant = require('../src/main/games/valorant');

const INI = `[/Script/ShooterGame.ShooterGameUserSettings]
bUseVSync=True
FullscreenMode=0
LastUserConfirmedResolutionSizeX=1920
LastUserConfirmedResolutionSizeY=1080
FrameRateLimit=0.000000

[ScalabilityGroups]
sg.ResolutionQuality=100.000000
sg.ViewDistanceQuality=3
sg.AntiAliasingQuality=3
sg.ShadowQuality=3
sg.PostProcessQuality=3
sg.TextureQuality=3
sg.EffectsQuality=3
sg.FoliageQuality=3
sg.ShadingQuality=3
`;

test('presets only contain quality groups the game exposes', () => {
  const allowed = new Set([
    'sg.ResolutionQuality',
    'sg.ViewDistanceQuality',
    'sg.AntiAliasingQuality',
    'sg.ShadowQuality',
    'sg.PostProcessQuality',
    'sg.TextureQuality',
    'sg.EffectsQuality',
    'sg.FoliageQuality',
    'sg.ShadingQuality',
    'bUseVSync',
    'FrameRateLimit',
    'FullscreenMode',
  ]);
  for (const preset of Object.values(valorant.PRESETS)) {
    assert.ok(preset.label && preset.description, `${preset.id} needs Turkish text`);
    for (const [key, value] of Object.entries(preset.values)) {
      assert.ok(allowed.has(key), `${preset.id}: unknown key ${key}`);
      if (key.startsWith('sg.') && key !== 'sg.ResolutionQuality') {
        assert.ok(Number(value) >= 0 && Number(value) <= 3, `${preset.id}: ${key} out of range`);
      }
    }
  }
});

test('applyPreset lowers the quality groups and disables vsync', () => {
  const { text, changes, skipped } = valorant.applyPreset(INI, 'maxFps');
  assert.equal(skipped.length, 0);
  const keys = changes.map((c) => c.key);
  assert.ok(keys.includes('sg.ShadowQuality'));
  assert.ok(keys.includes('bUseVSync'));
  const doc = require('../src/main/util/ini').parseIni(text);
  const get = (key) => {
    const line = doc.lines.find((l) => l.type === 'kv' && l.key === key);
    return line ? line.value : null;
  };
  assert.equal(get('sg.ShadowQuality'), '0');
  assert.equal(get('bUseVSync'), 'False');
  assert.equal(get('sg.ResolutionQuality'), '100.000000', 'resolution scale is left untouched');
  assert.equal(get('FrameRateLimit'), '0.000000', 'frame cap is left to the user');
  assert.equal(get('LastUserConfirmedResolutionSizeX'), '1920');
});

test('applyPreset is idempotent', () => {
  const first = valorant.applyPreset(INI, 'balanced');
  const second = valorant.applyPreset(first.text, 'balanced');
  assert.equal(second.changes.length, 0);
});

test('missing keys are skipped and reported', () => {
  const { changes, skipped } = valorant.applyPreset('[ScalabilityGroups]\nsg.ShadowQuality=3\n', 'maxFps');
  assert.deepEqual(changes.map((c) => c.key), ['sg.ShadowQuality']);
  assert.ok(skipped.length > 0);
  assert.ok(skipped.every((s) => s.reason === 'dosyada bulunamadı'));
});

test('preset changes describe old and new values for the UI', () => {
  const { changes } = valorant.applyPreset(INI, 'maxFps');
  const shadow = changes.find((c) => c.key === 'sg.ShadowQuality');
  assert.equal(shadow.fromDisplay, 'Yüksek');
  assert.equal(shadow.toDisplay, 'Çok düşük');
});

test('readSettings reports the values the game currently has', () => {
  const rows = valorant.readSettings(INI);
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
  assert.equal(byKey['sg.ResolutionQuality'].display, '%100');
  assert.equal(byKey['sg.ViewDistanceQuality'].display, 'Yüksek');
  assert.equal(byKey.bUseVSync.display, 'Açık');
  assert.deepEqual(rows.map((r) => r.key).slice(0, 2), ['sg.ResolutionQuality', 'sg.ViewDistanceQuality']);
});
