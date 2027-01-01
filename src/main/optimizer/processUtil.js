'use strict';

const CLIENT_MARKERS = [
  'net.minecraft.client',
  'net.fabricmc',
  'cpw.mods',
  'net.neoforged',
  'org.quiltmc',
  'lunarclient',
  'badlion',
  'feather',
  'labymod',
  '.minecraft',
  'optifine',
];

const SERVER_MARKERS = [
  'nogui',
  'net.minecraft.server',
  'server.jar',
  'paperclip',
  'spigot',
  'bukkit',
  'purpur',
  'fabric-server-launch',
  'forge-server-launch',
  'server.properties',
];

function isJavaProcess(name) {
  return /^(javaw?|java)\.exe$/i.test(String(name || ''));
}

/** True when a Java command line belongs to a Minecraft client (not a server). */
function isMinecraftCommandLine(commandLine) {
  const text = String(commandLine || '').toLowerCase();
  if (!text) return false;
  if (SERVER_MARKERS.some((marker) => text.includes(marker))) return false;
  return CLIENT_MARKERS.some((marker) => text.includes(marker));
}

/**
 * Returns the running Minecraft process (with its command line) or null.
 * @param {object} platform platform implementation
 * @param {Array} [processes] optional pre-fetched process list
 * @param {Map} [cache] optional pid → boolean cache to avoid repeated lookups
 */
async function findMinecraftProcess(platform, processes, cache) {
  const list = processes || (await platform.processes.list());
  const java = list.filter((p) => isJavaProcess(p.name));
  if (!java.length) {
    if (cache) cache.clear();
    return null;
  }

  const alive = new Set(java.map((p) => p.pid));
  if (cache) {
    for (const pid of [...cache.keys()]) if (!alive.has(pid)) cache.delete(pid);
  }

  const unknown = java.filter((p) => !cache || !cache.has(p.pid));
  let details = [];
  if (unknown.length) {
    try {
      details = await platform.processes.details(unknown.map((p) => p.pid));
    } catch {
      details = [];
    }
    const byPid = new Map(details.map((d) => [d.pid, d]));
    for (const proc of unknown) {
      const detail = byPid.get(proc.pid);
      const isMc = Boolean(detail && isMinecraftCommandLine(detail.commandLine));
      if (cache) cache.set(proc.pid, isMc);
      if (isMc) {
        return { pid: proc.pid, name: proc.name, memBytes: proc.memBytes, path: detail.path, commandLine: detail.commandLine };
      }
    }
  }

  for (const proc of java) {
    if (cache && cache.get(proc.pid)) {
      return { pid: proc.pid, name: proc.name, memBytes: proc.memBytes, path: null, commandLine: null };
    }
  }
  return null;
}

module.exports = { isJavaProcess, isMinecraftCommandLine, findMinecraftProcess, CLIENT_MARKERS, SERVER_MARKERS };
