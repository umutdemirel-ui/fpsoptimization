'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Static contract test for the IPC surface: every channel the preload exposes
 * must have a handler in main.js, and the renderer must never call a channel
 * that the preload does not expose.
 */
const MAIN = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');
const PRELOAD = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload', 'preload.js'), 'utf8');
const RENDERER_DIR = path.join(__dirname, '..', 'src', 'renderer', 'js');

function preloadSet(name) {
  const block = new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\);`).exec(PRELOAD);
  assert.ok(block, `${name} block not found`);
  return new Set([...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));
}

const INVOKE = preloadSet('CHANNELS');
const EVENTS = preloadSet('EVENTS');

test('every exposed invoke channel has a main-process handler', () => {
  const handlers = new Set([...MAIN.matchAll(/'([a-z]+:[A-Za-z]+)':\s*async/g)].map((m) => m[1]));
  const missing = [...INVOKE].filter((channel) => !handlers.has(channel));
  assert.deepEqual(missing, [], 'preload exposes channels main.js does not implement');
});

test('main.js does not define unreachable channels', () => {
  const handlers = new Set([...MAIN.matchAll(/'([a-z]+:[A-Za-z]+)':\s*async/g)].map((m) => m[1]));
  const orphans = [...handlers].filter((channel) => !INVOKE.has(channel));
  assert.deepEqual(orphans, [], 'handlers that the preload never exposes');
});

test('renderer only uses known channels', () => {
  const used = new Set();
  for (const file of fs.readdirSync(RENDERER_DIR)) {
    const code = fs.readFileSync(path.join(RENDERER_DIR, file), 'utf8');
    for (const m of code.matchAll(/(?:api|window\.api)\(\s*'([^']+)'/g)) used.add(m[1]);
    for (const m of code.matchAll(/apiOn\(\s*'([^']+)'/g)) used.add(m[1]);
    for (const m of code.matchAll(/window\.fps\.invoke\(\s*'([^']+)'/g)) used.add(m[1]);
  }
  const invalid = [...used].filter((channel) => !INVOKE.has(channel) && !EVENTS.has(channel));
  assert.deepEqual(invalid, [], 'renderer calls channels the preload does not expose');
  const unusedEvents = [...EVENTS].filter((event) => !used.has(event));
  assert.deepEqual(unusedEvents, ['log:cleared'], 'only the log clear event is currently unused');
});

test('preload whitelists and window hardening are in place', () => {
  assert.match(PRELOAD, /contextBridge\.exposeInMainWorld\('fps'/);
  assert.match(PRELOAD, /if \(!CHANNELS\.has\(channel\)\)/);
  assert.match(PRELOAD, /if \(!EVENTS\.has\(channel\)\) return \(\) => \{\}/);
  const main = MAIN;
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /sandbox: true/, 'the renderer runs inside the Chromium sandbox');
  assert.match(main, /will-navigate/, 'top level navigation is blocked');
  assert.ok(!/process\.env/.test(PRELOAD), 'a sandboxed preload cannot rely on process.env');
  assert.match(main, /preload: path\.join\(__dirname, '\.\.', 'preload', 'preload\.js'\)/);
  assert.match(main, /setWindowOpenHandler/);
  assert.match(main, /requestSingleInstanceLock/);
});

test('renderer HTML ships a restrictive content security policy', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /default-src 'self'/);
  assert.match(html, /script-src 'self'/);
  assert.match(html, /connect-src 'none'/);
  assert.ok(!/<script>/.test(html), 'no inline scripts');
  assert.ok(!/\son[a-z]+=/i.test(html), 'no inline event handlers');
});

test('every error returned to the renderer is user readable', () => {
  assert.match(MAIN, /return \{ __error: message, userFacing: isUser, channel \}/);
  assert.match(MAIN, /toUserMessage\(err\)/);
});
