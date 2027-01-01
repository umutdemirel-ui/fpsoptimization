'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fsp = require('node:fs/promises');
const text = require('../src/main/util/text');
const fsx = require('../src/main/util/fsx');
const { AppError, toUserMessage } = require('../src/main/util/errors');

test('compareVersions orders numeric segments', () => {
  assert.equal(text.compareVersions('1.20.1', '1.20.2'), -1);
  assert.equal(text.compareVersions('1.21', '1.20.9'), 1);
  assert.equal(text.compareVersions('1.20.1', '1.20.1'), 0);
  assert.equal(text.compareVersions('1.21.10', '1.21.9'), 1, 'numeric not lexical');
  assert.equal(text.versionAtLeast('1.21.2', '1.21.2'), true);
  assert.equal(text.versionAtLeast('1.21.1', '1.21.2'), false);
});

test('windows and posix paths join correctly', () => {
  assert.equal(text.joinPath('C:\\Users\\Oyuncu', '.minecraft', 'options.txt'), 'C:\\Users\\Oyuncu\\.minecraft\\options.txt');
  assert.equal(text.joinPath('C:\\', 'mods'), 'C:\\mods');
  assert.equal(text.joinPath('/tmp', 'a', 'b.txt'), '/tmp/a/b.txt');
  assert.equal(text.baseName('C:\\a\\options.txt'), 'options.txt');
  assert.equal(text.dirName('C:\\a\\options.txt'), 'C:\\a');
});

test('sanitizeName strips characters Windows forbids', () => {
  const name = text.sanitizeName('mod: "name" <1>|?*', 'fallback');
  assert.ok(!/[<>:"|?*]/.test(name));
  assert.equal(text.sanitizeName('', 'fallback'), 'fallback');
  assert.ok(name.length <= 120);
});

test('clamp and formatBytes behave', () => {
  assert.equal(text.clamp(5, 1, 3), 3);
  assert.equal(text.clamp(-1, 0, 10), 0);
  assert.equal(text.formatBytes(1536), '1.5 KB');
  assert.equal(text.formatBytes(0), '0 B');
});

test('shortHash is stable and short', () => {
  const a = text.shortHash('/a/b/c');
  assert.equal(a, text.shortHash('/a/b/c'));
  assert.notEqual(a, text.shortHash('/a/b/d'));
  assert.equal(a.length, 8);
});

test('fsx round-trips BOM, CRLF and UTF-16 files', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'fpsopt-'));
  const bom = path.join(dir, 'bom.json');
  const utf16 = path.join(dir, 'u16.txt');
  const plain = path.join(dir, 'plain.txt');

  await fsp.writeFile(bom, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"a":1}', 'utf8')]));
  const readBom = await fsx.readTextAuto(bom);
  assert.equal(readBom.encoding, 'utf8-bom');
  assert.equal((await fsx.readJson(bom)).a, 1, 'BOM does not break JSON parsing');

  await fsx.writeTextAtomic(utf16, 'merhaba\r\ndünya', 'utf16le');
  const readU16 = await fsx.readTextAuto(utf16);
  assert.equal(readU16.encoding, 'utf16le');
  assert.equal(readU16.text, 'merhaba\r\ndünya');

  await fsx.writeTextAtomic(plain, 'satır1\r\nsatır2\r\n');
  assert.equal((await fsx.readTextAuto(plain)).text, 'satır1\r\nsatır2\r\n');
});

test('readJson returns null for missing and empty files', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'fpsopt-'));
  assert.equal(await fsx.readJson(path.join(dir, 'nope.json')), null);
  const empty = path.join(dir, 'empty.json');
  await fsp.writeFile(empty, '');
  assert.equal(await fsx.readJson(empty), null);
});

test('fsx directory helpers are safe on missing paths', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'fpsopt-'));
  assert.equal(await fsx.isDir(path.join(dir, 'x')), false);
  assert.equal(await fsx.isFile(path.join(dir, 'x')), false);
  assert.equal(await fsx.statSafe(path.join(dir, 'x')), null);
  assert.deepEqual(await fsx.listDir(path.join(dir, 'x')), []);
  assert.deepEqual(await fsx.listDirs(path.join(dir, 'x')), []);
  await fsx.ensureDir(path.join(dir, 'deep', 'nested'));
  assert.equal(await fsx.isDir(path.join(dir, 'deep', 'nested')), true);
});

test('errors translate into user facing Turkish messages', () => {
  assert.equal(toUserMessage(new AppError('Oyun çalışıyor.')), 'Oyun çalışıyor.');
  assert.match(toUserMessage(Object.assign(new Error('x'), { code: 'EACCES' })), /Erişim reddedildi/);
  assert.match(toUserMessage(Object.assign(new Error('x'), { code: 'ENOENT' })), /bulunamadı/);
  assert.equal(toUserMessage(null), 'Bilinmeyen hata.');
});
