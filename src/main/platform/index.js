'use strict';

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

module.exports = { createPlatform };
