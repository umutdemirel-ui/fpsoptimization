'use strict';

/**
 * Dependency-free syntax gate.
 *
 * `npm test` only loads the files the tests import, so a typo in a rarely
 * exercised file (a renderer page, a script) can slip into a release. This
 * walks the source tree and runs `node --check` on every JavaScript file.
 * It is deliberately not a style linter - adding ESLint would mean another
 * dependency (and another lockfile update) for a project this size.
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TARGETS = ['src', 'scripts', 'tests'];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git']);

function collect(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collect(full, out);
    else if (/\.(c?js)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const files = TARGETS.flatMap((target) => collect(path.join(ROOT, target), []));
const failures = [];

for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    failures.push({ file: path.relative(ROOT, file), output: (result.stderr || '').trim() });
  }
}

if (failures.length) {
  console.error(`${failures.length} dosyada sözdizimi hatası var:`);
  for (const failure of failures) {
    console.error(`\n${failure.file}\n${failure.output}`);
  }
  process.exit(1);
}

console.log(`${files.length} JavaScript dosyası sözdizimi denetiminden geçti.`);
