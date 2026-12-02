'use strict';

const { formatBytes } = require('../util/text');

/**
 * Background application helpers.
 *
 * Processes in PROTECTED_PROCESSES are never listed as kill candidates and
 * are never terminated: Windows core processes, anti-cheat services and the
 * game itself.
 */

const PROTECTED_PROCESSES = new Set(
  [
    'system',
    'registry',
    'idle',
    'memcompression',
    'smss.exe',
    'csrss.exe',
    'wininit.exe',
    'winlogon.exe',
    'services.exe',
    'lsass.exe',
    'svchost.exe',
    'dwm.exe',
    'explorer.exe',
    'fontdrvhost.exe',
    'spoolsv.exe',
    'sihost.exe',
    'taskhostw.exe',
    'conhost.exe',
    'dllhost.exe',
    'runtimebroker.exe',
    'searchhost.exe',
    'startmenuexperiencehost.exe',
    'shellexperiencehost.exe',
    'textinputhost.exe',
    'ctfmon.exe',
    'audiodg.exe',
    'wmiprvse.exe',
    'securityhealthhost.exe',
    'securityhealthsystray.exe',
    'msmpeng.exe',
    'nissrv.exe',
    'cmd.exe',
    'powershell.exe',
    'pwsh.exe',
    'windowsterminal.exe',
    'taskmgr.exe',
    'reg.exe',
    'tasklist.exe',
    'taskkill.exe',
    'vgc.exe',
    'vgtray.exe',
    'riotclientservices.exe',
    'riotclientcrashhandler.exe',
    'valorant.exe',
    'valorant-win64-shipping.exe',
    'javaw.exe',
    'java.exe',
    'electron.exe',
    'fps optimizer.exe',
  ].map((n) => n.toLowerCase())
);

const KNOWN_APPS = {
  'chrome.exe': 'Google Chrome',
  'msedge.exe': 'Microsoft Edge',
  'firefox.exe': 'Mozilla Firefox',
  'brave.exe': 'Brave',
  'opera.exe': 'Opera',
  'discord.exe': 'Discord',
  'steam.exe': 'Steam',
  'steamwebhelper.exe': 'Steam Web Helper',
  'spotify.exe': 'Spotify',
  'onedrive.exe': 'OneDrive',
  'dropbox.exe': 'Dropbox',
  'epicgameslauncher.exe': 'Epic Games Launcher',
  'battle.net.exe': 'Battle.net',
  'googleupdate.exe': 'Google Update',
  'teams.exe': 'Microsoft Teams',
  'ms-teams.exe': 'Microsoft Teams',
  'slack.exe': 'Slack',
  'telegram.exe': 'Telegram',
  'whatsapp.exe': 'WhatsApp',
  'zoom.exe': 'Zoom',
  'obs64.exe': 'OBS Studio',
  'nvidia share.exe': 'NVIDIA Share',
  'nvdisplay.container.exe': 'NVIDIA Konteyner',
  'amdrsserv.exe': 'AMD Radeon Servisi',
  'minecraftlauncher.exe': 'Mojang Launcher',
  'modrinth app.exe': 'Modrinth App',
  'curseforge.exe': 'CurseForge',
  'prismlauncher.exe': 'Prism Launcher',
  'lunar client.exe': 'Lunar Client',
  'badlion client.exe': 'Badlion Client',
  'riotclientservices.exe': 'Riot Client',
  'vgtray.exe': 'Riot Vanguard',
  'code.exe': 'VS Code',
  'devenv.exe': 'Visual Studio',
  'winword.exe': 'Word',
  'excel.exe': 'Excel',
  'powerpnt.exe': 'PowerPoint',
};

const SUGGESTED = ['onedrive.exe', 'dropbox.exe', 'googleupdate.exe', 'epicgameslauncher.exe'];

function isProtected(name) {
  return PROTECTED_PROCESSES.has(String(name || '').toLowerCase());
}

/**
 * Groups the running processes into a list the user can pick from.
 * @returns {Promise<Array<{name,label,count,memBytes,memLabel,suggested,selected}>>}
 */
async function listBackgroundApps(platform, selected = []) {
  const list = await platform.processes.list();
  const selectedSet = new Set(selected.map((n) => String(n).toLowerCase()));
  const groups = new Map();
  for (const proc of list) {
    const key = String(proc.name).toLowerCase();
    if (isProtected(key)) continue;
    const existing = groups.get(key);
    if (existing) {
      existing.count++;
      existing.memBytes += proc.memBytes || 0;
    } else {
      groups.set(key, { name: proc.name, count: 1, memBytes: proc.memBytes || 0 });
    }
  }
  return [...groups.values()]
    .map((g) => ({
      name: g.name,
      label: KNOWN_APPS[g.name.toLowerCase()] || g.name.replace(/\.exe$/i, ''),
      count: g.count,
      memBytes: g.memBytes,
      memLabel: formatBytes(g.memBytes),
      suggested: SUGGESTED.includes(g.name.toLowerCase()),
      selected: selectedSet.has(g.name.toLowerCase()),
    }))
    .sort((a, b) => b.memBytes - a.memBytes);
}

module.exports = { PROTECTED_PROCESSES, KNOWN_APPS, SUGGESTED, isProtected, listBackgroundApps };
