'use strict';

/**
 * Picks the backend kind.
 *
 * The demo mode is requested with appending `--demo` to the command line. An
 * inline environment variable (`FPSOPT_DEMO=1 electron .`) is the shell syntax
 * of bash, not of cmd.exe/PowerShell, so it is not usable from npm scripts on
 * Windows - a flag works everywhere and is what `npm run dev:sim` uses.
 * `FPSOPT_DEMO=1` still works for scripts and CI.
 */
function detectPlatformKind({ platform = process.platform, env = process.env, argv = process.argv } = {}) {
  const demoFlag = Array.isArray(argv) && argv.some((arg) => String(arg) === '--demo');
  const demoEnv = Boolean(env && env.FPSOPT_DEMO === '1');
  if (demoFlag || demoEnv) return 'sim';
  return platform === 'win32' ? 'win' : 'sim';
}

/**
 * Chooses the platform implementation.
 *
 * - `win`  real Windows backend (reg.exe, powercfg.exe, tasklist.exe, CIM)
 * - `sim`  sandboxed simulation used for development, tests and the demo mode
 */
function createPlatform({ kind, logger, simRoot } = {}) {
  if (kind === 'win') {
    return require('./win').create({ logger });
  }
  return require('./sim').create({ logger, root: simRoot });
}

module.exports = { createPlatform, detectPlatformKind };
