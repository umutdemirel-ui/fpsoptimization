'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const jvm = require('../src/main/games/minecraft/jvm');

test('gcFlags returns the G1GC set and a bigger region for large heaps', () => {
  const small = jvm.gcFlags(4096);
  assert.ok(small.includes('-XX:+UseG1GC'));
  assert.ok(small.includes('-XX:G1HeapRegionSize=8M'));
  const large = jvm.gcFlags(16384);
  assert.ok(large.includes('-XX:G1HeapRegionSize=16M'));
  assert.ok(!large.includes('-XX:G1HeapRegionSize=8M'));
});

test('memoryFlags clamps to at least 512 MB and sets Xms equal to Xmx', () => {
  assert.deepEqual(jvm.memoryFlags(4096), ['-Xms4096M', '-Xmx4096M']);
  assert.deepEqual(jvm.memoryFlags(10), ['-Xms512M', '-Xmx512M']);
});

test('tokenize honours quotes and drops empty segments', () => {
  assert.deepEqual(jvm.tokenize('-Xmx4G  -Dfoo="a b" -Dbar=c'), ['-Xmx4G', '-Dfoo=a b', '-Dbar=c']);
  assert.deepEqual(jvm.tokenize(''), []);
  assert.deepEqual(jvm.tokenize('   '), []);
});

test('parseRamMb understands M and G suffixes', () => {
  assert.equal(jvm.parseRamMb(['-Xmx4096M']), 4096);
  assert.equal(jvm.parseRamMb(['-XX:+UseG1GC', '-Xmx4G']), 4096);
  assert.equal(jvm.parseRamMb(['-Xms2G']), null);
});

test('mergeArgs replaces managed flags and keeps custom ones', () => {
  const existing = '-Xmx2G -Xms2G -XX:+UseG1GC -Dfile.encoding=UTF-8 -Dlog4j2.formatMsgNoLookups=true';
  const merged = jvm.mergeArgs(existing, { ramMb: null, gc: true });
  assert.ok(merged.includes('-Dfile.encoding=UTF-8'));
  assert.ok(merged.includes('-Dlog4j2.formatMsgNoLookups=true'));
  assert.equal(merged.filter((a) => a.startsWith('-Xmx')).length, 0, 'memory flags are left to the launcher');
  assert.equal(merged.filter((a) => a === '-XX:+UseG1GC').length, 1);

  const withRam = jvm.mergeArgs(existing, { ramMb: 6144, gc: false });
  assert.deepEqual(withRam.slice(0, 2), ['-Xms6144M', '-Xmx6144M']);
  assert.ok(!withRam.includes('-XX:+UseG1GC'));
});

test('mergeArgs is idempotent', () => {
  const once = jvm.mergeArgs('-Xmx2G', { ramMb: 4096, gc: true });
  const twice = jvm.mergeArgs(once, { ramMb: 4096, gc: true });
  assert.deepEqual(twice, once);
});

test('mergeArgsString returns both array and string forms', () => {
  const { args, text } = jvm.mergeArgsString('-Xmx2G', { ramMb: null, gc: true });
  assert.ok(Array.isArray(args));
  assert.equal(text, args.join(' '));
});

test('requested RAM replaces existing memory flags instead of duplicating them', () => {
  const merged = jvm.mergeArgs('-Xms1024M -Xmx1024M', { ramMb: 2048, gc: false });
  assert.deepEqual(merged, ['-Xms2048M', '-Xmx2048M']);
});

test('recommendRam scales with the mod count and never exceeds the machine', () => {
  const vanilla = jvm.recommendRam(16 * 1024 ** 3, 0);
  assert.equal(vanilla.ramMb, 3072);
  const light = jvm.recommendRam(16 * 1024 ** 3, 5);
  assert.equal(light.ramMb, 4096);
  const heavy = jvm.recommendRam(16 * 1024 ** 3, 250);
  assert.equal(heavy.ramMb, 8192);
  const smallPc = jvm.recommendRam(6 * 1024 ** 3, 250);
  assert.ok(smallPc.ramMb <= 2048 + 1);
  const unknown = jvm.recommendRam(0, 0);
  assert.equal(unknown.ramMb, 4096);
});

test('formatRam prints GB for whole gigabytes', () => {
  assert.equal(jvm.formatRam(4096), '4 GB');
  assert.equal(jvm.formatRam(1536), '1.5 GB');
  assert.equal(jvm.formatRam(512), '512 MB');
});
