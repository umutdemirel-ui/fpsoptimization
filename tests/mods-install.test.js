'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fsp = require('node:fs/promises');
const crypto = require('node:crypto');
const mods = require('../src/main/games/minecraft/mods');

const JAR = Buffer.from('fake jar content');

function jarResponse(name, body = JAR, hash = null) {
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
    filename: name,
    hash,
  };
}

function makeFetch(routes, log = []) {
  return async (url) => {
    log.push(url);
    for (const [pattern, handler] of routes) {
      if (url.includes(pattern)) return handler(url);
    }
    return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
  };
}

function versionFor(filename, { sha512, url = 'https://cdn.modrinth.com/data/x/versions/1/file.jar', version_number = '1.0.0', type = 'release', published = '2026-01-01' } = {}) {
  const hashes = sha512 ? { sha512 } : {};
  return {
    ok: true,
    status: 200,
    json: async () => [
      {
        version_number,
        version_type: type,
        date_published: published,
        files: [{ primary: true, filename, url, hashes }],
      },
    ],
  };
}

async function tmpdir(t) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'fpsopt-mods-'));
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('installs a verified mod, writes the jar and logs it', async (t) => {
  const dir = await tmpdir(t);
  const sha = crypto.createHash('sha512').update(JAR).digest('hex');
  const log = [];
  const fetchImpl = makeFetch(
    [
      ['/version?', () => versionFor('sodium-fabric-0.6.0+mc1.21.1.jar', { sha512: sha })],
      ['https://cdn.modrinth.com', () => jarResponse('sodium.jar')],
    ],
    log
  );
  const messages = [];
  const results = await mods.installMods(
    { modsDir: dir, gameVersion: '1.21.1', loader: 'fabric', slugs: ['sodium'], existingFiles: [] },
    { fetchImpl, logger: { success: (m) => messages.push(m), warn: (m) => messages.push(m), info: () => {} } }
  );
  assert.equal(results.length, 1);
  assert.equal(results[0].status, 'installed');
  assert.equal(results[0].fileName, 'sodium-fabric-0.6.0+mc1.21.1.jar');
  assert.equal((await fsp.readFile(path.join(dir, results[0].fileName))).toString(), JAR.toString());
  assert.ok(log[0].includes('AANobbMI'), 'lookup uses the project id');
  assert.match(messages[0], /Sodium kuruldu/);
});

test('rejects a file whose hash does not match', async (t) => {
  const dir = await tmpdir(t);
  const fetchImpl = makeFetch([
    ['/version?', () => versionFor('sodium.jar', { sha512: 'deadbeef' })],
    ['https://cdn.modrinth.com', () => jarResponse('sodium.jar')],
  ]);
  const results = await mods.installMods(
    { modsDir: dir, gameVersion: '1.21.1', loader: 'fabric', slugs: ['sodium'] },
    { fetchImpl, logger: null }
  );
  assert.equal(results[0].status, 'error');
  assert.match(results[0].message, /doğrulama/);
  assert.deepEqual(await fsp.readdir(dir), [], 'nothing is written on a hash mismatch');
});

test('rejects an oversized download before buffering the body', async (t) => {
  const dir = await tmpdir(t);
  let bodyRead = false;
  const fetchImpl = makeFetch([
    ['/version?', () => versionFor('sodium.jar')],
    [
      'https://cdn.modrinth.com',
      () => ({
        ok: true,
        status: 200,
        headers: { get: (name) => (String(name).toLowerCase() === 'content-length' ? String(200 * 1024 * 1024) : null) },
        arrayBuffer: async () => {
          bodyRead = true;
          return new ArrayBuffer(0);
        },
      }),
    ],
  ]);
  const results = await mods.installMods(
    { modsDir: dir, gameVersion: '1.21.1', loader: 'fabric', slugs: ['sodium'] },
    { fetchImpl, logger: null }
  );
  assert.equal(results[0].status, 'error');
  assert.match(results[0].message, /boyutu/);
  assert.equal(bodyRead, false, 'the body is never downloaded');
  assert.deepEqual(await fsp.readdir(dir), []);
});

test('refuses plain http download URLs', async (t) => {
  const dir = await tmpdir(t);
  const fetchImpl = makeFetch([
    ['/version?', () => versionFor('sodium.jar', { url: 'http://insecure.example/x.jar' })],
  ]);
  const results = await mods.installMods(
    { modsDir: dir, gameVersion: '1.21.1', loader: 'fabric', slugs: ['sodium'] },
    { fetchImpl }
  );
  assert.equal(results[0].status, 'error');
  assert.match(results[0].message, /indirme bağlantısı/);
});

test('reports mods that have no build for the game version', async (t) => {
  const dir = await tmpdir(t);
  const fetchImpl = makeFetch([['/version?', () => ({ ok: true, status: 200, json: async () => [] })]]);
  const results = await mods.installMods(
    { modsDir: dir, gameVersion: '1.21.1', loader: 'fabric', slugs: ['sodium'] },
    { fetchImpl }
  );
  assert.equal(results[0].status, 'unavailable');
});

test('skips mods for unsupported loaders and unknown slugs', async (t) => {
  const dir = await tmpdir(t);
  const fetchImpl = makeFetch([]);
  const vanilla = await mods.installMods(
    { modsDir: dir, gameVersion: '1.21.1', loader: 'vanilla', slugs: ['sodium'] },
    { fetchImpl }
  );
  assert.equal(vanilla[0].status, 'error');
  assert.match(vanilla[0].message, /yükleyici/);

  const unknown = await mods.installMods(
    { modsDir: dir, gameVersion: '1.21.1', loader: 'fabric', slugs: ['not-a-mod'] },
    { fetchImpl }
  );
  assert.equal(unknown[0].status, 'error');
  assert.match(unknown[0].message, /Bilinmeyen mod/);
});

test('existing copies of the same mod are moved out of the mods folder', async (t) => {
  const dir = await tmpdir(t);
  const oldName = 'sodium-fabric-0.5.0+mc1.21.1.jar';
  await fsp.writeFile(path.join(dir, oldName), 'old');
  const fetchImpl = makeFetch([
    ['/version?', () => versionFor('sodium-fabric-0.6.0+mc1.21.1.jar')],
    ['https://cdn.modrinth.com', () => jarResponse('sodium-fabric-0.6.0+mc1.21.1.jar')],
  ]);
  const results = await mods.installMods(
    { modsDir: dir, gameVersion: '1.21.1', loader: 'fabric', slugs: ['sodium'], existingFiles: [oldName] },
    { fetchImpl }
  );
  assert.equal(results[0].status, 'installed');
  assert.deepEqual(results[0].disabled, [oldName]);
  const names = await fsp.readdir(dir);
  assert.ok(names.includes('sodium-fabric-0.6.0+mc1.21.1.jar'));
  assert.ok(!names.includes(oldName));
  const disabled = await fsp.readdir(path.join(dir, '.fps-optimizer-disabled'));
  assert.deepEqual(disabled, [oldName]);
});

test('mods requiring a missing dependency are skipped', async (t) => {
  const dir = await tmpdir(t);
  const withRequires = mods.PERF_MODS.find((m) => m.requires && m.requires.length);
  assert.ok(withRequires, 'the catalog has at least one mod with a dependency');
  const fetchImpl = makeFetch([]);
  const results = await mods.installMods(
    { modsDir: dir, gameVersion: '1.21.1', loader: 'fabric', slugs: [withRequires.slug] },
    { fetchImpl }
  );
  assert.equal(results[0].status, 'skipped');
  assert.match(results[0].message, /kurulmalı/);
});

test('file names are sanitised before they touch the disk', () => {
  assert.equal(mods.safeFileName('../../evil.jar'), 'evil.jar');
  assert.equal(mods.safeFileName('mod name?.jar'), 'mod name_.jar');
  assert.equal(mods.safeFileName('mod').endsWith('.jar'), true);
  assert.ok(!mods.safeFileName('a/b/c/d.jar').includes('/'));
});

/** Response whose body is a real stream, the way undici returns a download. */
function streamResponse(chunks, { declared = null } = {}) {
  return {
    ok: true,
    status: 200,
    headers: { get: (name) => (String(name).toLowerCase() === 'content-length' ? declared : null) },
    body: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
        controller.close();
      },
    }),
  };
}

test('streams the download and hashes it chunk by chunk', async (t) => {
  const dir = await tmpdir(t);
  const parts = [Buffer.from('chunk-one-'), Buffer.from('chunk-two-'), Buffer.from('chunk-three')];
  const body = Buffer.concat(parts);
  const sha = crypto.createHash('sha512').update(body).digest('hex');
  const fetchImpl = makeFetch([
    ['/version?', () => versionFor('sodium.jar', { sha512: sha })],
    ['https://cdn.modrinth.com', () => streamResponse(parts)],
  ]);
  const results = await mods.installMods(
    { modsDir: dir, gameVersion: '1.21.1', loader: 'fabric', slugs: ['sodium'] },
    { fetchImpl, logger: null }
  );
  assert.equal(results[0].status, 'installed');
  assert.equal((await fsp.readFile(path.join(dir, results[0].fileName))).toString(), body.toString());
  assert.deepEqual(await fsp.readdir(dir), [results[0].fileName], 'the .part file is renamed, not left behind');
});

test('stops a streamed download that lies about its size', async (t) => {
  const dir = await tmpdir(t);
  const megabyte = Buffer.alloc(1024 * 1024, 7);
  let produced = 0;
  // Endless body without a content-length header: the cap must trip mid-stream
  // instead of trusting the (missing) declaration and buffering everything.
  const endless = new ReadableStream({
    pull(controller) {
      produced += 1;
      controller.enqueue(new Uint8Array(megabyte));
    },
  });
  const fetchImpl = makeFetch([
    ['/version?', () => versionFor('sodium.jar')],
    ['https://cdn.modrinth.com', () => ({ ok: true, status: 200, headers: { get: () => null }, body: endless })],
  ]);
  const results = await mods.installMods(
    { modsDir: dir, gameVersion: '1.21.1', loader: 'fabric', slugs: ['sodium'] },
    { fetchImpl, logger: null }
  );
  assert.equal(results[0].status, 'error');
  assert.match(results[0].message, /boyutu/);
  assert.ok(produced <= 66, `only ~64 MB is consumed (produced ${produced} MB)`);
  assert.deepEqual(await fsp.readdir(dir), [], 'the partial file is removed');
});
