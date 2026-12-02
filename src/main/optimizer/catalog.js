'use strict';

/**
 * Known games and the process names they run under.
 * `javaVerify` marks entries that must be confirmed by inspecting the Java
 * command line (any Java program uses the same executable name).
 */
const GAMES = [
  { id: 'minecraft', name: 'Minecraft', kind: 'minecraft', processes: ['javaw.exe', 'java.exe'], javaVerify: true },
  { id: 'valorant', name: 'Valorant', kind: 'fps', processes: ['VALORANT-Win64-Shipping.exe'] },
  { id: 'cs2', name: 'Counter-Strike 2', kind: 'fps', processes: ['cs2.exe'] },
  { id: 'apex', name: 'Apex Legends', kind: 'fps', processes: ['r5apex.exe'] },
  { id: 'fortnite', name: 'Fortnite', kind: 'fps', processes: ['FortniteClient-Win64-Shipping.exe'] },
  { id: 'overwatch2', name: 'Overwatch 2', kind: 'fps', processes: ['Overwatch.exe'] },
  { id: 'cod', name: 'Call of Duty', kind: 'fps', processes: ['cod.exe', 'ModernWarfare.exe', 'BlackOps6.exe', 'cod24-cod.exe'] },
  { id: 'dota2', name: 'Dota 2', kind: 'fps', processes: ['dota2.exe'] },
  { id: 'lol', name: 'League of Legends', kind: 'fps', processes: ['League of Legends.exe'] },
  { id: 'rainbow6', name: 'Rainbow Six Siege', kind: 'fps', processes: ['RainbowSix.exe'] },
  { id: 'pubg', name: 'PUBG', kind: 'fps', processes: ['TslGame.exe'] },
  { id: 'rust', name: 'Rust', kind: 'fps', processes: ['RustClient.exe'] },
  { id: 'gta5', name: 'GTA V', kind: 'fps', processes: ['GTA5.exe'] },
  { id: 'rocketleague', name: 'Rocket League', kind: 'fps', processes: ['RocketLeague.exe'] },
  { id: 'dbd', name: 'Dead by Daylight', kind: 'fps', processes: ['DeadByDaylight-Win64-Shipping.exe'] },
  { id: 'thefinals', name: 'The Finals', kind: 'fps', processes: ['Discovery.exe'] },
  { id: 'marvelrivals', name: 'Marvel Rivals', kind: 'fps', processes: ['MarvelRivals.exe'] },
  { id: 'deltaforce', name: 'Delta Force', kind: 'fps', processes: ['DeltaForceClient-Win64-Shipping.exe'] },
  { id: 'roblox', name: 'Roblox', kind: 'fps', processes: ['RobloxPlayerBeta.exe'] },
];

function sanitizeCustomGame(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name || '').trim().slice(0, 60);
  const processes = (Array.isArray(raw.processes) ? raw.processes : [raw.process])
    .map((p) => String(p || '').trim())
    .filter((p) => /^[^\s\\/:*?"<>|]+\.exe$/i.test(p))
    .slice(0, 5);
  if (!name || !processes.length) return null;
  const id = `custom:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  return { id, name, kind: 'fps', processes, custom: true };
}

function buildCatalog(customGames = []) {
  const out = GAMES.slice();
  const seen = new Set(out.map((g) => g.id));
  for (const raw of customGames) {
    const game = sanitizeCustomGame(raw);
    if (game && !seen.has(game.id)) {
      seen.add(game.id);
      out.push(game);
    }
  }
  return out;
}

module.exports = { GAMES, buildCatalog, sanitizeCustomGame };
