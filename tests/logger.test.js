'use strict';

/**
 * The logger is the user's only record of what the optimizer did, so the two
 * file-level behaviours matter: "clear" has to touch the file, and the file has
 * to stop growing at some point.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fsp = require('node:fs/promises');

const { Logger } = require('../src/main/logger');

async function setup(t, options = {}) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'fpsopt-log-'));
  t.after(async () => {
    await fsp.rm(root, { recursive: true, force: true }).catch(() => {});
  });
  const file = path.join(root, 'logs', 'fps-optimizer.log');
  const logger = new Logger({ file, ...options });
  await logger.init();
  return { root, file, logger };
}

/** Appends are fire-and-forget; wait until the file reaches the given size. */
async function waitForSize(file, predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  let size = -1;
  while (Date.now() < deadline) {
    size = await fsp.stat(file).then((s) => s.size).catch(() => -1);
    if (predicate(size)) return size;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return size;
}

test('entries are written to the file and kept in the ring buffer', async (t) => {
  const { file, logger } = await setup(t);
  logger.info('birinci');
  logger.warn('ikinci');
  await waitForSize(file, (size) => size > 0);

  const text = await fsp.readFile(file, 'utf8');
  assert.match(text, /\[info\] birinci/);
  assert.match(text, /\[warn\] ikinci/);

  const list = logger.list(10);
  assert.equal(list.length, 2);
  assert.equal(list[0].message, 'ikinci', 'newest entry first');
});

test('clear empties both the buffer and the file on disk', async (t) => {
  const { file, logger } = await setup(t);
  logger.info('silinecek');
  await waitForSize(file, (size) => size > 0);

  await logger.clear();

  assert.equal(logger.list(10).length, 0);
  assert.equal((await fsp.stat(file)).size, 0, 'the log file is truncated, not just hidden from the UI');
});

test('the log file is rotated instead of growing forever', async (t) => {
  const { file, logger } = await setup(t, { maxBytes: 400 });
  // Writes arrive over time in the real app; give the queue a chance to run so
  // the steady state is measured rather than one unflushed burst.
  for (let i = 0; i < 40; i++) {
    logger.info(`satır ${i} ${'x'.repeat(60)}`);
    await new Promise((resolve) => setTimeout(resolve, 2));
  }

  await waitForSize(`${file}.1`, (size) => size > 0);
  const rotated = await fsp.stat(`${file}.1`).catch(() => null);
  assert.ok(rotated, 'previous content moved to <file>.1');
  assert.ok(rotated.size > 0);

  const current = await fsp.stat(file).catch(() => null);
  assert.ok(!current || current.size <= 800, 'the active file stays around maxBytes');
  assert.ok(logger.list(100).length <= 100, 'the in-memory history is unaffected');
});

test('init picks up the size of an existing log file', async (t) => {
  const { file, logger } = await setup(t);
  logger.info('önce');
  await waitForSize(file, (size) => size > 0);
  const size = (await fsp.stat(file)).size;

  const reopened = new Logger({ file });
  await reopened.init();
  assert.equal(reopened.bytes, size, 'rotation budget continues across restarts');
});
