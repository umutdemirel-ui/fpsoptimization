'use strict';

/**
 * Fixture tests for the Windows backend.
 *
 * These parsers consume output from reg.exe, tasklist.exe and powercfg.exe and
 * used to be untestable because the parsing lived inside the functions that
 * spawn the processes. They are pure now, so the real locale-dependent formats
 * can be asserted here; the simulation platform only documents the contract.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fsp = require('node:fs/promises');

const {
  parseCsvLine,
  parseRegQueryOutput,
  parseUsbSuspendOutput,
  cleanTempIn,
  TEMP_MIN_AGE_MS,
} = require('../src/main/platform/win');

const CRLF = (lines) => lines.join('\r\n');

// --------------------------------------------------------------- reg query

test('reg query output is parsed into type and value', () => {
  const stdout = CRLF([
    '',
    'HKEY_CURRENT_USER\\Control Panel\\Mouse',
    '    MouseSpeed    REG_SZ    0',
    '',
    '',
  ]);
  assert.deepEqual(parseRegQueryOutput(stdout, 'MouseSpeed'), { exists: true, type: 'REG_SZ', value: '0' });
});

test('value names containing spaces are matched exactly', () => {
  const stdout = CRLF([
    'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Games\\Task',
    '    GPU Priority    REG_DWORD    0x8',
    '    Priority    REG_DWORD    0x2',
    '',
  ]);
  assert.deepEqual(parseRegQueryOutput(stdout, 'GPU Priority'), { exists: true, type: 'REG_DWORD', value: '0x8' });
  assert.deepEqual(parseRegQueryOutput(stdout, 'Priority'), { exists: true, type: 'REG_DWORD', value: '0x2' });
});

test('an empty REG_SZ value is reported as existing, not missing', () => {
  const stdout = CRLF(['HKEY_CURRENT_USER\\Software\\Test', '    Empty    REG_SZ', '']);
  assert.deepEqual(parseRegQueryOutput(stdout, 'Empty'), { exists: true, type: 'REG_SZ', value: '' });
});

test('multi line (REG_MULTI_SZ) data keeps its first line', () => {
  const stdout = CRLF([
    'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces\\{abc}',
    '    IPAddress    REG_MULTI_SZ    10.0.0.7',
    '',
  ]);
  assert.deepEqual(parseRegQueryOutput(stdout, 'IPAddress'), { exists: true, type: 'REG_MULTI_SZ', value: '10.0.0.7' });
});

test('a missing value or a different value name reports exists: false', () => {
  const stdout = CRLF([
    'HKEY_CURRENT_USER\\Control Panel\\Mouse',
    '    MouseSensitivity    REG_SZ    10',
    '',
  ]);
  assert.deepEqual(parseRegQueryOutput(stdout, 'MouseSpeed'), { exists: false });
  assert.deepEqual(parseRegQueryOutput('', 'MouseSpeed'), { exists: false });
  // Turkish localised error output must not be mistaken for a value.
  assert.deepEqual(parseRegQueryOutput('HATA: Belirtilen kayÄ±t defteri anahtarÄ± bulunamadÄ±.', 'MouseSpeed'), {
    exists: false,
  });
});

// ----------------------------------------------------------------- tasklist

test('tasklist CSV rows are split on the real column layout', () => {
  const cols = parseCsvLine('"chrome.exe","2100","Console","1","980.123 K"');
  assert.deepEqual(cols, ['chrome.exe', '2100', 'Console', '1', '980.123 K']);
});

test('quoted commas and doubled quotes survive CSV parsing', () => {
  assert.deepEqual(parseCsvLine('"a,b.exe","12","Console","1","1.024 K"'), ['a,b.exe', '12', 'Console', '1', '1.024 K']);
  assert.deepEqual(parseCsvLine('"say ""hi"".exe","7","Console","1","5 K"'), ['say "hi".exe', '7', 'Console', '1', '5 K']);
  assert.deepEqual(parseCsvLine('"","","","",""'), ['', '', '', '', '']);
});

// ----------------------------------------------------------- powercfg query

test('USB selective suspend values are read as AC then DC', () => {
  const english = CRLF([
    'Power Scheme GUID: 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c  (High performance)',
    '  Subgroup GUID: 2a737441-1930-4202-b722-9ae9dafd8faa  (USB settings)',
    '    Power Setting GUID: 48e6b792-6e48-11dd-a531-0002b0a41b8a  (USB selective suspend setting)',
    '      Possible Setting Index: 000',
    '      Possible Setting Friendly Name: Disabled',
    '      Possible Setting Index: 001',
    '      Possible Setting Friendly Name: Enabled',
    '    Current AC Power Setting Index: 0x00000000',
    '    Current DC Power Setting Index: 0x00000001',
    '',
  ]);
  assert.deepEqual(parseUsbSuspendOutput(english), { ac: 0, dc: 1 });
});

test('localised powercfg output parses without matching labels', () => {
  // Turkish Windows: labels are translated, the hex values are not.
  const turkish = CRLF([
    'Güç Düzeni GUID: 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c  (Yüksek performans)',
    '  Alt Grup GUID: 2a737441-1930-4202-b722-9ae9dafd8faa  (USB ayarları)',
    '    Geçerli AC Güç Ayarı Dizini: 0x00000001',
    '    Geçerli DC Güç Ayarı Dizini: 0x00000000',
    '',
  ]);
  assert.deepEqual(parseUsbSuspendOutput(turkish), { ac: 1, dc: 0 });
});

test('unparsable powercfg output reports null instead of wrong values', () => {
  assert.equal(parseUsbSuspendOutput(''), null);
  assert.equal(parseUsbSuspendOutput('Bu ayar yok.'), null);
  assert.equal(parseUsbSuspendOutput('Current AC Power Setting Index: 0x00000000'), null);
});

// -------------------------------------------------------------- temp cleaner

async function makeTempFixture(t) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'fpsopt-temp-'));
  t.after(async () => {
    await fsp.rm(root, { recursive: true, force: true }).catch(() => {});
  });
  return root;
}

/** Backdates an entry so it looks old enough for the cleaner. */
async function age(target, ms) {
  const when = new Date(Date.now() - ms);
  await fsp.utimes(target, when, when);
}

test('temp cleaner removes only entries older than the age limit', async (t) => {
  const root = await makeTempFixture(t);
  const oldFile = path.join(root, 'installer-old.tmp');
  const newFile = path.join(root, 'in-use.tmp');
  await fsp.writeFile(oldFile, 'x'.repeat(2048));
  await fsp.writeFile(newFile, 'y');
  await age(oldFile, TEMP_MIN_AGE_MS + 60_000);

  const result = await cleanTempIn(root);

  assert.equal(result.removed, 1);
  assert.equal(result.skipped, 1);
  assert.equal(result.freedBytes, 2048);
  assert.equal(await fsp.stat(oldFile).catch(() => null), null, 'old entry is gone');
  assert.ok(await fsp.stat(newFile), 'recent entry is kept');
});

test('temp cleaner keeps the app own folders and never follows symlinks', async (t) => {
  const root = await makeTempFixture(t);
  const ownDir = path.join(root, 'fps-optimizer-preview');
  await fsp.mkdir(ownDir, { recursive: true });
  await fsp.writeFile(path.join(ownDir, 'state.json'), '{}');
  await age(ownDir, TEMP_MIN_AGE_MS * 10);

  const outside = await makeTempFixture(t);
  const preciousFile = path.join(outside, 'precious.txt');
  await fsp.writeFile(preciousFile, 'do not delete');
  const link = path.join(root, 'link-to-outside');
  await fsp.symlink(outside, link, 'dir').catch(() => null);

  const result = await cleanTempIn(root);

  assert.ok(await fsp.stat(ownDir), 'the app own folder is kept');
  assert.ok(await fsp.stat(path.join(ownDir, 'state.json')), 'its contents are kept');
  assert.ok(await fsp.stat(preciousFile), 'a directory behind a symlink is untouched');
  assert.equal(result.removed, 0);
});

test('temp cleaner reports the size of a directory tree it removes', async (t) => {
  const root = await makeTempFixture(t);
  const dir = path.join(root, 'nested');
  await fsp.mkdir(path.join(dir, 'deeper'), { recursive: true });
  await fsp.writeFile(path.join(dir, 'a.bin'), Buffer.alloc(1000));
  await fsp.writeFile(path.join(dir, 'deeper', 'b.bin'), Buffer.alloc(500));
  await age(path.join(dir, 'deeper', 'b.bin'), TEMP_MIN_AGE_MS * 2);
  await age(path.join(dir, 'a.bin'), TEMP_MIN_AGE_MS * 2);
  await age(path.join(dir, 'deeper'), TEMP_MIN_AGE_MS * 2);
  await age(dir, TEMP_MIN_AGE_MS * 2);

  const result = await cleanTempIn(root);

  assert.equal(result.removed, 1);
  assert.equal(result.freedBytes, 1500);
  assert.equal(await fsp.stat(dir).catch(() => null), null);
});

test('temp cleaner tolerates a missing folder', async (t) => {
  const root = await makeTempFixture(t);
  const result = await cleanTempIn(path.join(root, 'does-not-exist'));
  assert.deepEqual(
    { removed: result.removed, freedBytes: result.freedBytes, skipped: result.skipped },
    { removed: 0, freedBytes: 0, skipped: 0 }
  );
});
