'use strict';

const os = require('os');
const path = require('path');
const fsp = require('fs').promises;
const { execFile } = require('child_process');
const fsx = require('../util/fsx');

/**
 * Windows implementation of the platform interface.
 *
 * Everything is done with tools that ship with Windows (reg.exe, powercfg.exe,
 * tasklist.exe, PowerShell/CIM). No native modules are used, so the app runs
 * without extra runtime dependencies.
 */

const PS = 'powershell.exe';
const GUID_RE = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;

const PLANS = {
  balanced: '381b4222-f694-41f0-9685-ff5bb260df2e',
  high: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c',
  saver: 'a1841308-3541-4fab-bc81-f71556f20b4a',
  ultimate: 'e9a0b191-d0ad-11e7-9b83-0f4e5f2a1c0d',
};

const USB_SUBGROUP = '2a737441-1930-4202-b722-9ae9dafd8faa';
const USB_SUSPEND_SETTING = '48e6b792-6e48-11dd-a531-0002b0a41b8a';

const HIVES = {
  HKCU: 'HKEY_CURRENT_USER',
  HKLM: 'HKEY_LOCAL_MACHINE',
  HKU: 'HKEY_USERS',
  HKCR: 'HKEY_CLASSES_ROOT',
};

function firstLine(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean) || '';
}

function run(file, args, { timeout = 20000, maxBuffer = 32 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout, maxBuffer, encoding: 'utf8' }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
      resolve({
        code,
        stdout: stdout || '',
        stderr: stderr || '',
        error: error || null,
        timedOut: Boolean(error && error.killed),
      });
    });
  });
}

/** Runs a PowerShell script via -EncodedCommand so quoting can never go wrong. */
async function ps(script, { timeout = 45000 } = {}) {
  const wrapped = [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '$OutputEncoding = [System.Text.Encoding]::UTF8',
    script,
  ].join('\n');
  const encoded = Buffer.from(wrapped, 'utf16le').toString('base64');
  return run(PS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { timeout });
}

function fullKey(hive, key) {
  return `${HIVES[hive] || hive}\\${key}`;
}

function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

/**
 * Parses the output of `reg.exe query <key> /v <name>`.
 *
 * Columns are separated by at least four spaces, which is what reg.exe emits.
 * The trailing value group is optional so that an empty REG_SZ value (the line
 * ends after the type) is still recognised instead of looking like "missing".
 */
function parseRegQueryOutput(stdout, name) {
  const wanted = String(name).toLowerCase();
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const m = /^\s{2,}(.+?)\s{4,}(REG_[A-Z_]+)(?:\s{4,}(.*))?$/.exec(line);
    if (!m) continue;
    if (m[1].replace(/\\$/, '').toLowerCase() !== wanted) continue;
    return { exists: true, type: m[2], value: (m[3] || '').trim() };
  }
  return { exists: false };
}

/**
 * Parses `powercfg /query <scheme> <subgroup> <setting>`.
 *
 * powercfg output is localised, so the labels cannot be matched: the two
 * "Current ... Power Setting Index" values are the only 0x-prefixed numbers in
 * the output and always appear as AC first, DC second.
 */
function parseUsbSuspendOutput(stdout) {
  const hex = [...String(stdout || '').matchAll(/0x([0-9a-fA-F]{8})/g)].map((m) => parseInt(m[1], 16));
  if (hex.length < 2) return null;
  return { ac: hex[0], dc: hex[1] };
}

const reg = {
  async read(hive, key, name) {
    const r = await run('reg.exe', ['query', fullKey(hive, key), '/v', name]);
    if (r.code !== 0) return { exists: false };
    return parseRegQueryOutput(r.stdout, name);
  },

  async write(hive, key, name, type, value) {
    const r = await run('reg.exe', ['add', fullKey(hive, key), '/v', name, '/t', type, '/d', String(value), '/f']);
    if (r.code !== 0) {
      throw new Error(`Kayıt defteri değeri yazılamadı (${hive}\\${key}\\${name}): ${firstLine(r.stderr || r.stdout)}`);
    }
  },

  async remove(hive, key, name) {
    const current = await reg.read(hive, key, name);
    if (!current.exists) return false;
    const r = await run('reg.exe', ['delete', fullKey(hive, key), '/v', name, '/f']);
    if (r.code !== 0) {
      throw new Error(`Kayıt defteri değeri silinemedi (${hive}\\${key}\\${name}): ${firstLine(r.stderr || r.stdout)}`);
    }
    return true;
  },

  async listSubkeys(hive, key) {
    const r = await run('reg.exe', ['query', fullKey(hive, key)]);
    if (r.code !== 0) return [];
    const prefix = `${fullKey(hive, key).toUpperCase()}\\`;
    return r.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.toUpperCase().startsWith(prefix))
      .map((l) => l.slice(prefix.length))
      .filter(Boolean);
  },

  async keyExists(hive, key) {
    const r = await run('reg.exe', ['query', fullKey(hive, key)]);
    return r.code === 0;
  },
};

const power = {
  async getActivePlan() {
    const r = await run('powercfg.exe', ['/getactivescheme']);
    const m = GUID_RE.exec(r.stdout);
    if (!m) throw new Error(`Etkin güç planı okunamadı: ${firstLine(r.stderr || r.stdout)}`);
    const name = (r.stdout.match(/\(([^)]*)\)\s*$/) || [])[1] || '';
    return { guid: m[1].toLowerCase(), name: name.trim() };
  },

  async listPlans() {
    const r = await run('powercfg.exe', ['/list']);
    const out = [];
    const re = new RegExp(`${GUID_RE.source}\\s*\\(([^)]*)\\)`, 'g');
    let m;
    while ((m = re.exec(r.stdout))) {
      out.push({ guid: m[1].toLowerCase(), name: m[2].trim() });
    }
    return out;
  },

  async setActivePlan(guid) {
    const r = await run('powercfg.exe', ['/setactive', guid]);
    if (r.code !== 0) {
      throw new Error(`Güç planı değiştirilemedi: ${firstLine(r.stderr || r.stdout)}`);
    }
  },

  async duplicatePlan(guid) {
    const before = new Set((await power.listPlans()).map((p) => p.guid));
    const r = await run('powercfg.exe', ['/duplicatescheme', guid]);
    if (r.code !== 0) {
      throw new Error(`Güç planı kopyalanamadı: ${firstLine(r.stderr || r.stdout)}`);
    }
    const after = await power.listPlans();
    const created = after.find((p) => !before.has(p.guid));
    if (!created) throw new Error('Yeni güç planı bulunamadı.');
    return created.guid;
  },

  async deletePlan(guid) {
    const r = await run('powercfg.exe', ['/delete', guid]);
    return r.code === 0;
  },

  async getUsbSuspend(scheme) {
    const r = await run('powercfg.exe', ['/query', scheme, USB_SUBGROUP, USB_SUSPEND_SETTING]);
    if (r.code !== 0) throw new Error('USB askıya alma ayarı okunamadı.');
    const parsed = parseUsbSuspendOutput(r.stdout);
    if (!parsed) throw new Error('USB askıya alma değerleri çözümlenemedi.');
    return parsed;
  },

  async setUsbSuspend(scheme, ac, dc) {
    for (const [flag, value] of [['/setacvalueindex', ac], ['/setdcvalueindex', dc]]) {
      const r = await run('powercfg.exe', [flag, scheme, USB_SUBGROUP, USB_SUSPEND_SETTING, String(value)]);
      if (r.code !== 0) throw new Error(`USB askıya alma ayarı yazılamadı: ${firstLine(r.stderr || r.stdout)}`);
    }
    await run('powercfg.exe', ['/setactive', scheme]);
  },
};

const processes = {
  async list() {
    const r = await run('tasklist.exe', ['/fo', 'csv', '/nh'], { timeout: 15000 });
    if (r.code !== 0) throw new Error(`İşlem listesi alınamadı: ${firstLine(r.stderr || r.stdout)}`);
    const out = [];
    for (const line of r.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const cols = parseCsvLine(line);
      if (cols.length < 5) continue;
      const pid = Number(cols[1]);
      if (!Number.isFinite(pid) || pid <= 0) continue;
      const memKb = Number(String(cols[4]).replace(/[^\d]/g, '')) || 0;
      out.push({ pid, name: cols[0], memBytes: memKb * 1024 });
    }
    return out;
  },

  async details(pids) {
    const ids = (Array.isArray(pids) ? pids : [pids]).map(Number).filter((n) => Number.isFinite(n) && n > 0);
    if (!ids.length) return [];
    const out = [];
    for (let i = 0; i < ids.length; i += 20) {
      const chunk = ids.slice(i, i + 20);
      const filter = chunk.map((id) => `ProcessId=${id}`).join(' OR ');
      const script = `$p = @(Get-CimInstance Win32_Process -Filter "${filter}" -ErrorAction SilentlyContinue | Select-Object ProcessId,Name,ExecutablePath,CommandLine); if ($p.Count -eq 0) { '[]' } else { $p | ConvertTo-Json -Compress }`;
      const r = await ps(script, { timeout: 30000 });
      if (r.code !== 0) continue;
      try {
        const data = JSON.parse(r.stdout.trim() || '[]');
        const arr = Array.isArray(data) ? data : [data];
        for (const item of arr) {
          if (!item) continue;
          out.push({
            pid: Number(item.ProcessId),
            name: item.Name || null,
            path: item.ExecutablePath || null,
            commandLine: item.CommandLine || null,
          });
        }
      } catch {
        /* ignore malformed output for this chunk */
      }
    }
    return out;
  },

  async setPriority(pid, level) {
    const classes = { high: 'High', aboveNormal: 'AboveNormal', normal: 'Normal' };
    const script = `$p = Get-Process -Id ${Number(pid)} -ErrorAction Stop; $p.PriorityClass = '${classes[level] || 'High'}'; $p.PriorityClass.ToString()`;
    const r = await ps(script, { timeout: 15000 });
    if (r.code === 0) return { ok: true, method: 'powershell' };
    const wmicValue = { high: 128, aboveNormal: 32768, normal: 32 }[level] || 128;
    const fallback = await run('wmic.exe', ['process', 'where', `processid=${Number(pid)}`, 'CALL', 'setpriority', String(wmicValue)], { timeout: 15000 });
    if (fallback.code !== 0) {
      throw new Error(`İşlem önceliği ayarlanamadı: ${firstLine(r.stderr || r.stdout)}`);
    }
    return { ok: true, method: 'wmic' };
  },

  async kill(pids) {
    const results = [];
    for (const pid of Array.isArray(pids) ? pids : [pids]) {
      const id = Number(pid);
      if (!Number.isFinite(id) || id <= 0) continue;
      const r = await run('taskkill.exe', ['/PID', String(id), '/F'], { timeout: 15000 });
      results.push({ pid: id, ok: r.code === 0, message: firstLine(r.stderr || r.stdout) });
    }
    return results;
  },
};

function paths() {
  const env = process.env;
  const home = env.USERPROFILE || os.homedir();
  return {
    appData: env.APPDATA || path.join(home, 'AppData', 'Roaming'),
    localAppData: env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'),
    userProfile: home,
    programData: env.ProgramData || 'C:\\ProgramData',
    programFiles: env.ProgramFiles || 'C:\\Program Files',
    temp: os.tmpdir(),
    documents: path.join(home, 'Documents'),
  };
}

const SYSINFO_SCRIPT = `
$os = Get-CimInstance Win32_OperatingSystem
$cs = Get-CimInstance Win32_ComputerSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Where-Object { $_.Name } | ForEach-Object {
  @{ name = [string]$_.Name; driverVersion = [string]$_.DriverVersion; vramBytes = [uint64]$_.AdapterRAM; refreshRate = [int]$_.CurrentRefreshRate; resolution = [string]$_.VideoModeDescription }
})
$battery = @(Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue)
$disks = @(Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object {
  @{ name = [string]$_.FriendlyName; mediaType = [string]$_.MediaType; sizeBytes = [uint64]$_.Size }
})
$obj = [ordered]@{
  computerName = [string]$cs.Name
  os = @{ caption = [string]$os.Caption; version = [string]$os.Version; build = [int]$os.BuildNumber; arch = [string]$os.OSArchitecture }
  cpu = @{ name = [string]$cpu.Name; cores = [int]$cpu.NumberOfCores; threads = [int]$cpu.NumberOfLogicalProcessors }
  memory = @{ totalBytes = [uint64]$cs.TotalPhysicalMemory; freeBytes = [uint64]$os.FreePhysicalMemory * 1024 }
  gpu = $gpus
  displays = @($gpus | Where-Object { $_.refreshRate -gt 0 } | ForEach-Object { @{ refreshRate = [int]$_.refreshRate; resolution = $_.resolution } })
  disks = $disks
  isLaptop = (($cs.PCSystemType -eq 2) -or ($battery.Count -gt 0))
}
$obj | ConvertTo-Json -Depth 5 -Compress
`;

/** Only entries older than this are deleted: younger files are usually live. */
const TEMP_MIN_AGE_MS = 24 * 60 * 60 * 1000;
/** Name prefixes that must never be removed by the temp cleaner. */
const TEMP_KEEP = ['fps-optimizer', 'fpsoptimizer'];

/**
 * Removes stale entries from a temporary folder.
 *
 * Deleting the whole folder is destructive: a temp file written a minute ago
 * normally belongs to a running installer or to another application that is
 * still using it. Only entries older than `minAgeMs` are removed, the app's own
 * folders are always kept, symlinks are never followed, and anything that
 * cannot be removed is skipped and reported.
 */
async function cleanTempIn(dir, { minAgeMs = TEMP_MIN_AGE_MS, keep = TEMP_KEEP, now = Date.now() } = {}) {
  const prefixes = keep.map((name) => String(name).toLowerCase());
  const isKept = (name) => prefixes.some((prefix) => name.startsWith(prefix));
  let freedBytes = 0;
  let removed = 0;
  let skipped = 0;
  for (const entry of await fsx.listDir(dir)) {
    const name = String(entry.name);
    if (isKept(name.toLowerCase()) || entry.isSymbolicLink()) {
      skipped++;
      continue;
    }
    const full = path.join(dir, name);
    const stat = await fsx.statSafe(full);
    if (!stat || now - stat.mtimeMs < minAgeMs) {
      skipped++;
      continue;
    }
    const size = await dirSize(full);
    try {
      await fsp.rm(full, { recursive: true, force: true });
      freedBytes += size;
      removed++;
    } catch {
      /* in use by another program */
      skipped++;
    }
  }
  return { freedBytes, removed, skipped, path: dir, minAgeMs };
}

const DISPLAY_CLASS_KEY = 'SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}';

function parseQword(value) {
  try {
    return Number(BigInt(String(value)));
  } catch {
    return 0;
  }
}

async function readVramByName() {
  const map = new Map();
  for (const sub of await reg.listSubkeys('HKLM', DISPLAY_CLASS_KEY)) {
    if (!/^\d{4}$/.test(sub)) continue;
    const desc = await reg.read('HKLM', `${DISPLAY_CLASS_KEY}\\${sub}`, 'DriverDesc');
    if (!desc.exists) continue;
    const size = await reg.read('HKLM', `${DISPLAY_CLASS_KEY}\\${sub}`, 'HardwareInformation.qwMemorySize');
    if (!size.exists) continue;
    const bytes = parseQword(size.value);
    if (bytes > 0) map.set(desc.value.toLowerCase(), bytes);
  }
  return map;
}

function guessJavaVendor(exe) {
  const lower = String(exe).toLowerCase();
  if (lower.includes('adoptium') || lower.includes('temurin')) return 'Eclipse Temurin';
  if (lower.includes('corretto')) return 'Amazon Corretto';
  if (lower.includes('bellsoft') || lower.includes('liberica')) return 'BellSoft Liberica';
  if (lower.includes('zulu')) return 'Azul Zulu';
  if (lower.includes('microsoft')) return 'Microsoft OpenJDK';
  if (lower.includes('java')) return 'Oracle / OpenJDK';
  return 'Java';
}

async function findJava() {
  const p = paths();
  const candidates = new Set();

  const where = await run('where.exe', ['java'], { timeout: 8000 });
  for (const line of where.stdout.split(/\r?\n/)) {
    if (line.trim()) candidates.add(line.trim());
  }

  const regRoots = [
    'SOFTWARE\\JavaSoft\\Java Runtime Environment',
    'SOFTWARE\\JavaSoft\\JDK',
    'SOFTWARE\\Eclipse Adoptium',
    'SOFTWARE\\Microsoft\\JDK',
  ];
  for (const key of regRoots) {
    for (const sub of await reg.listSubkeys('HKLM', key)) {
      const home = await reg.read('HKLM', `${key}\\${sub}`, 'JavaHome');
      if (home.exists && home.value) candidates.add(path.join(home.value, 'bin', 'java.exe'));
    }
  }

  const vendorDirs = ['Eclipse Adoptium', 'Java', 'Microsoft', 'BellSoft', 'Amazon Corretto', 'Zulu'];
  for (const vendor of vendorDirs) {
    const base = path.join(p.programFiles, vendor);
    for (const name of await fsx.listDirs(base)) {
      candidates.add(path.join(base, name, 'bin', 'java.exe'));
    }
  }

  const out = [];
  for (const exe of candidates) {
    if (out.length >= 8) break;
    if (!(await fsx.isFile(exe))) continue;
    const r = await run(exe, ['-version'], { timeout: 8000 });
    const text = `${r.stderr || ''}\n${r.stdout || ''}`;
    const m = /version "([^"]+)"/.exec(text) || /(\d+(?:\.\d+)+)/.exec(text);
    out.push({ path: exe, version: m ? m[1] : 'bilinmiyor', vendor: guessJavaVendor(exe) });
  }
  return out;
}

async function dirSize(target, budget = { count: 0 }) {
  let total = 0;
  const stat = await fsx.statSafe(target);
  if (!stat) return 0;
  if (stat.isFile()) return stat.size;
  const entries = await fsx.listDir(target);
  for (const entry of entries) {
    if (budget.count++ > 200000) break;
    total += await dirSize(path.join(target, entry.name), budget);
  }
  return total;
}

function create({ logger } = {}) {
  let sysInfoCache = null;
  // Elevation cannot change while the process runs, so the answer is cached:
  // `isAdmin` is consulted by every admin tweak and by the dashboard poll.
  let adminCache = null;

  async function getSysInfo() {
    if (sysInfoCache && Date.now() - sysInfoCache.at < 30000) return sysInfoCache.value;
    const r = await ps(SYSINFO_SCRIPT, { timeout: 60000 });
    if (r.code !== 0) {
      throw new Error(`Sistem bilgileri okunamadı: ${firstLine(r.stderr || r.stdout)}`);
    }
    let data;
    try {
      data = JSON.parse(r.stdout.trim());
    } catch {
      throw new Error('Sistem bilgileri çözümlenemedi.');
    }

    const gpus = Array.isArray(data.gpu) ? data.gpu : data.gpu ? [data.gpu] : [];
    try {
      const vram = await readVramByName();
      for (const gpu of gpus) {
        const bytes = vram.get(String(gpu.name || '').toLowerCase());
        if (bytes) gpu.vramBytes = bytes;
      }
    } catch {
      /* keep AdapterRAM values */
    }

    const value = {
      computerName: data.computerName || os.hostname(),
      os: {
        caption: data.os?.caption || 'Windows',
        version: data.os?.version || os.release(),
        build: Number(data.os?.build) || 0,
        arch: data.os?.arch || process.arch,
      },
      cpu: {
        name: data.cpu?.name || os.cpus()[0]?.model || 'Bilinmiyor',
        cores: Number(data.cpu?.cores) || 0,
        threads: Number(data.cpu?.threads) || os.cpus().length,
      },
      memory: {
        totalBytes: Number(data.memory?.totalBytes) || os.totalmem(),
        freeBytes: Number(data.memory?.freeBytes) || os.freemem(),
      },
      gpu: gpus.map((g) => ({
        name: g.name || 'Bilinmiyor',
        driverVersion: g.driverVersion || '',
        vramBytes: Number(g.vramBytes) || 0,
      })),
      displays: (Array.isArray(data.displays) ? data.displays : data.displays ? [data.displays] : []).map((d) => ({
        refreshRate: Number(d.refreshRate) || 0,
        resolution: d.resolution || '',
      })),
      disks: (Array.isArray(data.disks) ? data.disks : data.disks ? [data.disks] : []).map((d) => ({
        name: d.name || '',
        mediaType: d.mediaType || '',
        sizeBytes: Number(d.sizeBytes) || 0,
      })),
      isLaptop: Boolean(data.isLaptop),
    };

    try {
      value.powerPlan = await power.getActivePlan();
    } catch {
      value.powerPlan = null;
    }

    sysInfoCache = { at: Date.now(), value };
    return value;
  }

  return {
    kind: 'win',
    ready: async () => {},
    label: 'Windows',
    run,
    ps,
    paths,
    reg,
    power,
    processes,
    getSysInfo,
    getMemoryTotal: () => os.totalmem(),
    async getRefreshRate() {
      try {
        const info = await getSysInfo();
        return info.displays.reduce((max, d) => Math.max(max, d.refreshRate || 0), 0);
      } catch {
        return 0;
      }
    },
    findJava,

    async isAdmin() {
      if (adminCache !== null) return adminCache;
      const session = await run('net.exe', ['session'], { timeout: 8000 });
      if (session.code === 0) {
        adminCache = true;
        return true;
      }
      // `net session` also fails when the "Server" service is stopped - a very
      // common tweak on gaming PCs - so confirm with a token check before
      // telling an elevated user that they are not an administrator.
      const check = await ps(
        '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
        { timeout: 15000 }
      );
      adminCache = check.code === 0 && String(check.stdout).trim().toLowerCase() === 'true';
      return adminCache;
    },

    async relaunchElevated() {
      const exe = process.execPath.replace(/'/g, "''");
      const args = process.argv
        .slice(1)
        .map((a) => `'${String(a).replace(/'/g, "''")}'`)
        .join(',');
      const r = await ps(`Start-Process -FilePath '${exe}' -Verb RunAs -ArgumentList @(${args})`, { timeout: 30000 });
      if (r.code !== 0) throw new Error(`Yönetici olarak yeniden başlatılamadı: ${firstLine(r.stderr || r.stdout)}`);
      return true;
    },

    async createRestorePoint(description) {
      const safe = String(description || 'FPS Optimizer').replace(/'/g, "''").slice(0, 120);
      const r = await ps(`Checkpoint-Computer -Description '${safe}' -RestorePointType 'MODIFY_SETTINGS' -ErrorAction Stop; 'OK'`, { timeout: 180000 });
      if (r.code !== 0) {
        return { ok: false, message: firstLine(r.stderr || r.stdout) || 'Geri yükleme noktası oluşturulamadı.' };
      }
      return { ok: true, message: 'Sistem geri yükleme noktası oluşturuldu.' };
    },

    async cleanTemp(options = {}) {
      return cleanTempIn(os.tmpdir(), options);
    },

    async flushDns() {
      const r = await run('ipconfig.exe', ['/flushdns'], { timeout: 15000 });
      if (r.code !== 0) throw new Error(`DNS önbelleği temizlenemedi: ${firstLine(r.stderr || r.stdout)}`);
      return true;
    },
  };
}

module.exports = {
  create,
  PLANS,
  USB_SUBGROUP,
  USB_SUSPEND_SETTING,
  TEMP_MIN_AGE_MS,
  TEMP_KEEP,
  parseCsvLine,
  parseRegQueryOutput,
  parseUsbSuspendOutput,
  cleanTempIn,
  run,
  ps,
};
