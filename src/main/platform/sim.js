'use strict';

const path = require('path');
const fsx = require('../util/fsx');

/**
 * Simulated platform used for development, tests and the built-in demo mode.
 *
 * It behaves like a Windows PC (registry, power plans, processes) but keeps
 * everything inside a sandbox folder. No real system setting is touched.
 */

const PLANS = {
  balanced: '381b4222-f694-41f0-9685-ff5bb260df2e',
  high: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c',
  saver: 'a1841308-3541-4fab-bc81-f71556f20b4a',
  ultimate: 'e9a0b191-d0ad-11e7-9b83-0f4e5f2a1c0d',
};

const PLAN_NAMES = {
  [PLANS.balanced]: 'Dengeli',
  [PLANS.high]: 'Yüksek performans',
  [PLANS.saver]: 'Güç tasarrufu',
  [PLANS.ultimate]: 'Maksimum performans',
};

const IFACE_A = '{6f1c2b3a-1111-4a2b-9c3d-0123456789ab}';
const IFACE_B = '{9a8b7c6d-2222-4e5f-8a9b-abcdef012345}';

const SEED_REGISTRY = [
  ['HKCU', 'Software\\Microsoft\\GameBar', 'AutoGameModeEnabled', 'REG_DWORD', 1],
  ['HKCU', 'Software\\Microsoft\\GameBar', 'ShowStartupPanel', 'REG_DWORD', 1],
  ['HKCU', 'Software\\Microsoft\\GameBar', 'UseNexusForGameBarEnabled', 'REG_DWORD', 1],
  ['HKCU', 'System\\GameConfigStore', 'GameDVR_Enabled', 'REG_DWORD', 1],
  ['HKCU', 'Control Panel\\Mouse', 'MouseSpeed', 'REG_DWORD', 1],
  ['HKCU', 'Control Panel\\Mouse', 'MouseThreshold1', 'REG_DWORD', 6],
  ['HKCU', 'Control Panel\\Mouse', 'MouseThreshold2', 'REG_DWORD', 10],
  ['HKCU', 'Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications', 'GlobalUserDisabled', 'REG_DWORD', 0],
  ['HKCU', 'Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings', 'NOC_GLOBAL_SETTING_TOASTS_ENABLED', 'REG_DWORD', 1],
  ['HKCU', 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects', 'VisualFXSetting', 'REG_DWORD', 1],
  ['HKLM', 'SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers', 'HwSchMode', 'REG_DWORD', 1],
  ['HKLM', 'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile', 'NetworkThrottlingIndex', 'REG_DWORD', 10],
  ['HKLM', 'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Games\\Task', 'Priority', 'REG_DWORD', 2],
  ['HKLM', 'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Games\\Task', 'GPU Priority', 'REG_DWORD', 8],
  ['HKLM', 'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Games\\Task', 'Scheduling Category', 'REG_SZ', 'High'],
  ['HKLM', 'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Games\\Task', 'SFIO Priority', 'REG_SZ', 'High'],
  ['HKLM', 'SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces\\{6f1c2b3a-1111-4a2b-9c3d-0123456789ab}', 'DhcpIPAddress', 'REG_SZ', '192.168.1.42'],
  ['HKLM', 'SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces\\{9a8b7c6d-2222-4e5f-8a9b-abcdef012345}', 'IPAddress', 'REG_MULTI_SZ', '10.0.0.7'],
];

const BASE_PROCESSES = [
  { pid: 100, name: 'System', mem: 140 * 1024 * 1024 },
  { pid: 104, name: 'smss.exe', mem: 1 * 1024 * 1024 },
  { pid: 320, name: 'csrss.exe', mem: 6 * 1024 * 1024 },
  { pid: 408, name: 'wininit.exe', mem: 2 * 1024 * 1024 },
  { pid: 444, name: 'services.exe', mem: 9 * 1024 * 1024 },
  { pid: 468, name: 'lsass.exe', mem: 12 * 1024 * 1024 },
  { pid: 620, name: 'svchost.exe', mem: 34 * 1024 * 1024 },
  { pid: 812, name: 'dwm.exe', mem: 96 * 1024 * 1024 },
  { pid: 980, name: 'explorer.exe', mem: 210 * 1024 * 1024 },
  { pid: 1210, name: 'SearchHost.exe', mem: 88 * 1024 * 1024 },
  { pid: 1320, name: 'RuntimeBroker.exe', mem: 22 * 1024 * 1024 },
  { pid: 1500, name: 'audiodg.exe', mem: 18 * 1024 * 1024 },
  { pid: 2100, name: 'chrome.exe', mem: 980 * 1024 * 1024 },
  { pid: 2200, name: 'Discord.exe', mem: 430 * 1024 * 1024 },
  { pid: 2300, name: 'Steam.exe', mem: 260 * 1024 * 1024 },
  { pid: 2400, name: 'OneDrive.exe', mem: 120 * 1024 * 1024 },
  { pid: 2500, name: 'Spotify.exe', mem: 310 * 1024 * 1024 },
  { pid: 2600, name: 'EpicGamesLauncher.exe', mem: 240 * 1024 * 1024 },
  { pid: 2700, name: 'GoogleUpdate.exe', mem: 12 * 1024 * 1024 },
  { pid: 2800, name: 'vgc.exe', mem: 26 * 1024 * 1024 },
  { pid: 2810, name: 'vgtray.exe', mem: 30 * 1024 * 1024 },
  { pid: 2820, name: 'RiotClientServices.exe', mem: 150 * 1024 * 1024 },
];

const SIM_GAMES = {
  minecraft: [
    {
      pid: 5001,
      name: 'javaw.exe',
      mem: 2600 * 1024 * 1024,
      path: 'C:\\Program Files\\Eclipse Adoptium\\jdk-21.0.5.11-hotspot\\bin\\javaw.exe',
      commandLine:
        '"C:\\Program Files\\Eclipse Adoptium\\jdk-21.0.5.11-hotspot\\bin\\javaw.exe" -Xmx4096M -XX:+UseG1GC -Djava.library.path=C:\\Users\\Oyuncu\\AppData\\Roaming\\.minecraft\\natives -cp C:\\Users\\Oyuncu\\AppData\\Roaming\\.minecraft\\libraries\\net\\minecraft\\client\\1.21.1\\client-1.21.1.jar net.minecraft.client.main.Main --username Oyuncu --version 1.21.1',
    },
  ],
  valorant: [
    { pid: 6000, name: 'VALORANT.exe', mem: 180 * 1024 * 1024, path: 'C:\\Riot Games\\VALORANT\\Live\\VALORANT.exe', commandLine: '"C:\\Riot Games\\VALORANT\\Live\\VALORANT.exe" --launch-product=valorant --launch-patchline=live' },
    { pid: 6001, name: 'VALORANT-Win64-Shipping.exe', mem: 3200 * 1024 * 1024, path: 'C:\\Riot Games\\VALORANT\\Live\\Binaries\\Win64\\VALORANT-Win64-Shipping.exe', commandLine: '"C:\\Riot Games\\VALORANT\\Live\\Binaries\\Win64\\VALORANT-Win64-Shipping.exe" VALORANT -windowed -ResX=1920 -ResY=1080' },
  ],
  cs2: [{ pid: 7001, name: 'cs2.exe', mem: 4100 * 1024 * 1024, path: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Counter-Strike Global Offensive\\game\\bin\\win64\\cs2.exe', commandLine: '"C:\\Program Files (x86)\\Steam\\steamapps\\common\\Counter-Strike Global Offensive\\game\\bin\\win64\\cs2.exe" -steam' }],
};

const OPTIONS_TXT = `version:3465
ao:true
biomeBlendRadius:2
enableVsync:true
entityDistanceScaling:1.0
entityShadows:true
fov:0.0
fovEffectScale:1.0
gamma:0.5
graphicsMode:1
guiScale:0
maxFps:120
mipmapLevels:4
particles:0
renderClouds:true
renderDistance:12
simulationDistance:12
bobView:true
autoJump:false
attackIndicator:1
narrator:0
soundCategory_master:1.0
soundCategory_music:0.0
soundCategory_blocks:1.0
pauseOnLostFocus:true
fullscreen:false
key_keyboard.forward:key.keyboard.w
key_keyboard.left:key.keyboard.a
key_keyboard.back:key.keyboard.s
key_keyboard.right:key.keyboard.d
key_keyboard.jump:key.keyboard.space
key_keyboard.sneak:key.keyboard.left.shift
key_keyboard.sprint:key.keyboard.left.control
key_mouse.attack:key.mouse.left
key_mouse.use:key.mouse.right
lang:tr_tr
lastServer:oyun.example.com:25565
`;

const VALORANT_INI = `[/Script/ShooterGame.ShooterGameUserSettings]
bUseVSync=True
FullscreenMode=0
LastUserConfirmedResolutionSizeX=1920
LastUserConfirmedResolutionSizeY=1080
FrameRateLimit=0.000000
MouseSensitivity=1.000000

[ScalabilityGroups]
sg.ResolutionQuality=100.000000
sg.ViewDistanceQuality=3
sg.AntiAliasingQuality=3
sg.ShadowQuality=3
sg.PostProcessQuality=3
sg.TextureQuality=3
sg.EffectsQuality=3
sg.FoliageQuality=3
sg.ShadingQuality=3

[ShaderPipelineCache.CacheFile]
LastOpened=ShooterGame
`;

function regKey(hive, key, name) {
  return `${hive}|${key}|${name}`;
}

function printValue(type, value) {
  if (type === 'REG_DWORD' || type === 'REG_QWORD') {
    const n = Number(value);
    if (Number.isFinite(n)) return `0x${(n >>> 0).toString(16)}`;
  }
  return String(value);
}

function create({ root, logger } = {}) {
  const base = root || path.join(require('os').tmpdir(), 'fps-optimizer-sim');
  const stateFile = path.join(base, 'sim-state.json');

  const p = {
    appData: path.join(base, 'AppData', 'Roaming'),
    localAppData: path.join(base, 'AppData', 'Local'),
    userProfile: path.join(base, 'Users', 'Oyuncu'),
    programData: path.join(base, 'ProgramData'),
    programFiles: path.join(base, 'Program Files'),
    temp: path.join(base, 'Temp'),
    documents: path.join(base, 'Users', 'Oyuncu', 'Documents'),
  };

  let state = null;
  let fixturesReady = false;

  function defaultState() {
    const registry = {};
    for (const [hive, key, name, type, value] of SEED_REGISTRY) {
      registry[regKey(hive, key, name)] = { type, value: String(value) };
    }
    return {
      registry,
      power: {
        active: PLANS.balanced,
        plans: [PLANS.balanced, PLANS.high, PLANS.saver],
        usbSuspend: {},
      },
      priorities: {},
      games: [],
    };
  }

  async function loadState() {
    if (state) return state;
    const loaded = await fsx.readJson(stateFile);
    state = loaded && loaded.registry ? { ...defaultState(), ...loaded } : defaultState();
    return state;
  }

  async function saveState() {
    await fsx.writeJsonAtomic(stateFile, state);
  }

  async function writeIfMissing(file, content, encoding = 'utf8') {
    if (await fsx.isFile(file)) return;
    await fsx.writeTextAtomic(file, content, encoding);
  }

  async function ensureFixtures() {
    if (fixturesReady) return;
    await fsx.ensureDir(base);
    await loadState();

    // Official launcher
    const mc = path.join(p.appData, '.minecraft');
    await writeIfMissing(path.join(mc, 'options.txt'), OPTIONS_TXT);
    await writeIfMissing(
      path.join(mc, 'launcher_profiles.json'),
      JSON.stringify(
        {
          profiles: {
            latest: { created: '2024-01-01T10:00:00.000Z', lastUsed: '2026-11-30T20:00:00.000Z', lastVersionId: 'latest-release', name: 'latest-release', type: 'latest-release' },
            '1.20.1': { created: '2024-05-05T10:00:00.000Z', javaArgs: '-Xmx2G', lastUsed: '2026-11-20T18:00:00.000Z', lastVersionId: '1.20.1', name: 'Vanilya 1.20.1', type: 'custom' },
          },
          settings: { enableSnapshots: true },
        },
        null,
        2
      )
    );
    await writeIfMissing(path.join(mc, 'versions', '1.20.1', '1.20.1.json'), JSON.stringify({ id: '1.20.1' }, null, 2));
    await writeIfMissing(path.join(mc, 'versions', '1.21.1', '1.21.1.json'), JSON.stringify({ id: '1.21.1' }, null, 2));

    // Modrinth App profile (Fabric)
    const modrinth = path.join(p.appData, 'ModrinthApp', 'profiles', 'Fabric 1.21.1');
    await writeIfMissing(path.join(modrinth, 'options.txt'), OPTIONS_TXT.replace('version:3465', 'version:3955'));
    await writeIfMissing(
      path.join(modrinth, 'profile.json'),
      JSON.stringify(
        {
          id: 'modrinth-fabric-1211',
          name: 'Fabric 1.21.1',
          path: modrinth,
          game_version: '1.21.1',
          loader: 'fabric',
          loader_version: '0.16.10',
          java: { extra_arguments: ['-Xmx2G'] },
          memory: { minimum: 1024, maximum: 2048 },
        },
        null,
        2
      )
    );
    for (const jar of ['fabric-api-0.110.0+1.21.1.jar', 'sodium-fabric-0.6.0+mc1.21.1.jar', 'modmenu-11.0.3.jar']) {
      await writeIfMissing(path.join(modrinth, 'mods', jar), 'simulated mod file');
    }

    // Prism Launcher instance (Forge modpack)
    const prism = path.join(p.appData, 'PrismLauncher', 'instances', 'All the Mods 9');
    await writeIfMissing(
      path.join(prism, 'instance.cfg'),
      `[General]
name=All the Mods 9
InstanceType=OneSix
OverrideMemory=true
MinMemAlloc=1024
MaxMemAlloc=4096
OverrideJavaArgs=true
JvmArgs="-Xmx4096M"
`
    );
    await writeIfMissing(
      path.join(prism, 'mmc-pack.json'),
      JSON.stringify(
        {
          components: [
            { uid: 'net.minecraft', version: '1.20.1' },
            { uid: 'net.minecraftforge', version: '47.3.0' },
          ],
        },
        null,
        2
      )
    );
    await writeIfMissing(path.join(prism, '.minecraft', 'options.txt'), OPTIONS_TXT);
    const modpackMods = [
      'jei-1.20.1-forge-15.3.0.4.jar',
      'journeymap-1.20.1-forge-5.9.21.jar',
      'create-1.20.1-0.5.1.j.jar',
      'flywheel-1.20.1-0.6.11.jar',
      'curios-forge-5.9.1+1.20.1.jar',
      'patchouli-1.20.1-84-forge.jar',
      'terrablender-1.20.1-3.0.1.169.jar',
      'geckolib-forge-1.20.1-4.4.7.jar',
      'botania-1.20.1-445.jar',
      'mekanism-1.20.1-10.4.0.jar',
      'ae2-1.20.1-15.0.16.jar',
      'ferrite-core-6.0.1-forge.jar',
    ];
    for (const jar of modpackMods) {
      await writeIfMissing(path.join(prism, '.minecraft', 'mods', jar), 'simulated mod file');
    }

    // CurseForge instance (written with a BOM like the real app does)
    const cf = path.join(p.userProfile, 'curseforge', 'minecraft', 'Instances', 'Better MC');
    await writeIfMissing(path.join(cf, 'options.txt'), OPTIONS_TXT);
    await writeIfMissing(
      path.join(cf, 'minecraftinstance.json'),
      JSON.stringify(
        {
          name: 'Better MC',
          minecraftVersion: '1.20.1',
          baseModLoader: { name: 'fabric', loaderVersion: '0.16.9' },
          allocatedMemory: 4096,
          isMemoryOverride: true,
          javaArgsOverride: null,
          lastPlayed: '2026-11-28T21:00:00.000Z',
        },
        null,
        2
      ),
      'utf8-bom'
    );
    for (const jar of ['fabric-api-0.92.2+1.20.1.jar', 'lithium-fabric-0.11.1+mc1.20.1.jar', 'sodium-fabric-0.5.11+mc1.20.1.jar']) {
      await writeIfMissing(path.join(cf, 'mods', jar), 'simulated mod file');
    }

    // Badlion Client
    await writeIfMissing(path.join(p.appData, '.minecraft', 'Badlion Client', 'options.txt'), OPTIONS_TXT.replace('maxFps:120', 'maxFps:240'));

    // Valorant
    const valConfig = path.join(p.localAppData, 'VALORANT', 'Saved', 'Config', '7f2ab9c1d4e84f0a9b3c5d6e7f80912', 'Windows', 'GameUserSettings.ini');
    await writeIfMissing(valConfig, VALORANT_INI);
    const install = path.join(base, 'Riot Games', 'VALORANT');
    await writeIfMissing(path.join(install, 'Live', 'Binaries', 'Win64', 'VALORANT-Win64-Shipping.exe'), 'simulated executable');
    await writeIfMissing(
      path.join(p.programData, 'Riot Games', 'Metadata', 'valorant.live', 'valorant.live.product_settings.yaml'),
      `product:
  id: valorant
  name: VALORANT
product_install_full_path: "${install.replace(/\\/g, '/')}"
`
    );

    await fsx.ensureDir(p.temp);
    fixturesReady = true;
  }

  function currentProcesses() {
    const games = state.games || [];
    const list = BASE_PROCESSES.map((proc) => ({ pid: proc.pid, name: proc.name, memBytes: proc.mem }));
    for (const gameId of games) {
      for (const proc of SIM_GAMES[gameId] || []) {
        list.push({ pid: proc.pid, name: proc.name, memBytes: proc.mem });
      }
    }
    return list;
  }

  function findProc(pid) {
    for (const proc of BASE_PROCESSES) if (proc.pid === pid) return proc;
    for (const gameId of state.games || []) {
      for (const proc of SIM_GAMES[gameId] || []) if (proc.pid === pid) return proc;
    }
    return null;
  }

  const reg = {
    async read(hive, key, name) {
      await ensureFixtures();
      const entry = state.registry[regKey(hive, key, name)];
      if (!entry) return { exists: false };
      return { exists: true, type: entry.type, value: printValue(entry.type, entry.value) };
    },
    async write(hive, key, name, type, value) {
      await ensureFixtures();
      state.registry[regKey(hive, key, name)] = { type, value: String(value) };
      await saveState();
    },
    async remove(hive, key, name) {
      await ensureFixtures();
      const k = regKey(hive, key, name);
      if (!(k in state.registry)) return false;
      delete state.registry[k];
      await saveState();
      return true;
    },
    async listSubkeys(hive, key) {
      await ensureFixtures();
      if (key === 'SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces') return [IFACE_A, IFACE_B];
      const prefix = `${hive}|${key}|`;
      const names = new Set();
      for (const k of Object.keys(state.registry)) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        const parts = rest.split('|');
        if (parts.length >= 2) names.add(parts.slice(0, -1).join('|'));
      }
      return [...names];
    },
    async keyExists(hive, key) {
      await ensureFixtures();
      const prefix = `${hive}|${key}|`;
      return Object.keys(state.registry).some((k) => k.startsWith(prefix));
    },
  };

  const power = {
    async getActivePlan() {
      await ensureFixtures();
      return { guid: state.power.active, name: PLAN_NAMES[state.power.active] || 'Özel plan' };
    },
    async listPlans() {
      await ensureFixtures();
      return state.power.plans.map((guid) => ({ guid, name: PLAN_NAMES[guid] || 'Özel plan' }));
    },
    async setActivePlan(guid) {
      await ensureFixtures();
      if (!state.power.plans.includes(guid)) throw new Error('Güç planı bulunamadı.');
      state.power.active = guid;
      await saveState();
    },
    async duplicatePlan(guid) {
      await ensureFixtures();
      const newGuid = 'b1c2d3e4-0000-4a5b-8c7d-9e0f1a2b3c4d';
      if (!state.power.plans.includes(newGuid)) state.power.plans.push(newGuid);
      await saveState();
      return newGuid;
    },
    async deletePlan(guid) {
      await ensureFixtures();
      state.power.plans = state.power.plans.filter((g) => g !== guid);
      if (state.power.active === guid) state.power.active = PLANS.balanced;
      await saveState();
      return true;
    },
    async getUsbSuspend(scheme) {
      await ensureFixtures();
      return state.power.usbSuspend[scheme] || { ac: 1, dc: 1 };
    },
    async setUsbSuspend(scheme, ac, dc) {
      await ensureFixtures();
      state.power.usbSuspend[scheme] = { ac, dc };
      await saveState();
    },
  };

  const processes = {
    async list() {
      await ensureFixtures();
      return currentProcesses();
    },
    async details(pids) {
      await ensureFixtures();
      const ids = (Array.isArray(pids) ? pids : [pids]).map(Number);
      return ids
        .map((pid) => findProc(pid))
        .filter(Boolean)
        .map((proc) => ({
          pid: proc.pid,
          name: proc.name,
          path: proc.path || `C:\\Windows\\System32\\${proc.name}`,
          commandLine: proc.commandLine || `"C:\\Windows\\System32\\${proc.name}"`,
        }));
    },
    async setPriority(pid, level) {
      await ensureFixtures();
      const proc = findProc(Number(pid));
      if (!proc) throw new Error('İşlem bulunamadı.');
      state.priorities[proc.pid] = level;
      await saveState();
      return { ok: true, method: 'sim' };
    },
    async kill(pids) {
      await ensureFixtures();
      const results = [];
      for (const pid of Array.isArray(pids) ? pids : [pids]) {
        const proc = findProc(Number(pid));
        results.push({ pid: Number(pid), ok: Boolean(proc), message: proc ? 'Sonlandırıldı (simülasyon).' : 'İşlem bulunamadı.' });
      }
      return results;
    },
  };

  const sim = {
    root: base,
    games: Object.keys(SIM_GAMES),
    /** Simulated display refresh rate in Hz (used by the FPS cap suggestions). */
    refreshRate: 144,
    setRefreshRate(hz) {
      const value = Number(hz);
      if (Number.isFinite(value) && value >= 30 && value <= 500) sim.refreshRate = Math.round(value);
      return sim.refreshRate;
    },
    async startGame(gameId) {
      await ensureFixtures();
      if (!SIM_GAMES[gameId]) throw new Error(`Bilinmeyen simülasyon oyunu: ${gameId}`);
      if (!state.games.includes(gameId)) state.games.push(gameId);
      await saveState();
    },
    async stopGame(gameId) {
      await ensureFixtures();
      state.games = state.games.filter((g) => g !== gameId);
      await saveState();
    },
    async stopAllGames() {
      await ensureFixtures();
      state.games = [];
      await saveState();
    },
    async reset() {
      state = defaultState();
      await saveState();
    },
    getState() {
      return state;
    },
  };

  return {
    kind: 'sim',
    label: 'Simülasyon',
    sim,
    paths: () => p,
    /** Creates the simulated PC (files, registry, running processes) on first use. */
    ready: () => ensureFixtures(),
    reg,
    power,
    processes,
    async getSysInfo() {
      await ensureFixtures();
      return {
        computerName: 'OYUNCU-PC',
        os: { caption: 'Windows 11 Pro (simülasyon)', version: '10.0.26100', build: 26100, arch: '64-bit' },
        cpu: { name: 'AMD Ryzen 5 5600X 6-Core Processor', cores: 6, threads: 12 },
        memory: { totalBytes: 16 * 1024 * 1024 * 1024, freeBytes: 7.4 * 1024 * 1024 * 1024 },
        gpu: [{ name: 'NVIDIA GeForce RTX 3060', driverVersion: '32.0.15.7602', vramBytes: 12 * 1024 * 1024 * 1024 }],
        displays: [{ refreshRate: sim.refreshRate, resolution: '1920 x 1080' }],
        disks: [{ name: 'Samsung SSD 980 1TB', mediaType: 'SSD', sizeBytes: 1000204886016 }],
        isLaptop: false,
        powerPlan: await power.getActivePlan(),
      };
    },
    getMemoryTotal: () => 16 * 1024 * 1024 * 1024,
    async getRefreshRate() {
      await ensureFixtures();
      return sim.refreshRate;
    },
    async findJava() {
      await ensureFixtures();
      return [
        {
          path: 'C:\\Program Files\\Eclipse Adoptium\\jdk-21.0.5.11-hotspot\\bin\\java.exe',
          version: '21.0.5',
          vendor: 'Eclipse Temurin',
        },
      ];
    },
    async isAdmin() {
      return true;
    },
    async relaunchElevated() {
      return true;
    },
    async createRestorePoint() {
      return { ok: true, message: 'Geri yükleme noktası oluşturuldu (simülasyon).' };
    },
    async cleanTemp() {
      return { freedBytes: 1342177280, removed: 842, path: 'C:\\Users\\Oyuncu\\AppData\\Local\\Temp' };
    },
    async flushDns() {
      return true;
    },
  };
}

module.exports = { create, PLANS, SIM_GAMES, BASE_PROCESSES, SEED_REGISTRY, IFACE_A, IFACE_B, OPTIONS_TXT, VALORANT_INI };
