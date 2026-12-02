'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ini = require('../src/main/util/ini');

const SAMPLE = '[General]\r\nname=Test\r\nJvmArgs="-Xmx4G -XX:+UseG1GC"\r\nempty=\r\n; comment\r\n[Controls]\r\nforward=W\r\n';

test('parseIni keeps sections, comments and values', () => {
  const doc = ini.parseIni(SAMPLE);
  assert.equal(doc.newline, '\r\n');
  assert.equal(ini.getValue(doc, 'General', 'name'), 'Test');
  assert.equal(ini.getValue(doc, 'General', 'JvmArgs'), '-Xmx4G -XX:+UseG1GC');
  assert.equal(ini.getValue(doc, 'General', 'empty'), '');
  assert.equal(ini.getValue(doc, 'Controls', 'forward'), 'W');
  assert.equal(ini.getValue(doc, 'General', 'missing'), null);
});

test('setValue preserves comments, ordering and quoting', () => {
  const doc = ini.parseIni(SAMPLE);
  ini.setValue(doc, 'General', 'name', 'Changed');
  ini.setValue(doc, 'General', 'MinMemAlloc', '1024');
  const out = ini.serializeIni(doc);
  assert.match(out, /; comment/);
  assert.match(out, /name=Changed\r\n/);
  assert.match(out, /MinMemAlloc=1024/);
  assert.ok(out.indexOf('name=Changed') < out.indexOf('[Controls]'));
});

test('setValue quotes values containing equals signs (Prism JvmArgs)', () => {
  const doc = ini.parseIni('[General]\nname=x\n');
  ini.setValue(doc, 'General', 'JvmArgs', '-Xmx4096M -Dfile.encoding=UTF-8');
  const out = ini.serializeIni(doc);
  assert.match(out, /JvmArgs="-Xmx4096M -Dfile\.encoding=UTF-8"/);
  assert.equal(ini.getValue(ini.parseIni(out), 'General', 'JvmArgs'), '-Xmx4096M -Dfile.encoding=UTF-8');
});

test('new sections are appended and removeKey works', () => {
  const doc = ini.parseIni('[General]\nname=x\n');
  ini.setValue(doc, 'Other', 'key', '1');
  ini.removeKey(doc, 'General', 'name');
  const parsed = ini.parseIni(ini.serializeIni(doc));
  assert.equal(ini.getValue(parsed, 'Other', 'key'), '1');
  assert.equal(ini.getValue(parsed, 'General', 'name'), null);
  assert.equal(ini.hasSection(parsed, 'Other'), true);
});

test('toObject exposes sections as nested objects', () => {
  const obj = ini.toObject(ini.parseIni(SAMPLE));
  assert.equal(obj.General.name, 'Test');
  assert.equal(obj.Controls.forward, 'W');
});

test('detectNewline falls back to LF', () => {
  assert.equal(ini.detectNewline('[A]\nb=1\n'), '\n');
  assert.equal(ini.detectNewline('[A]\r\nb=1\r\n'), '\r\n');
});
