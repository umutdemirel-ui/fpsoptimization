'use strict';

/**
 * UI preview server (development only).
 *
 * Serves the real renderer and answers the same IPC channels main.js does,
 * backed by the simulation platform (no real Windows setting is touched).
 * It exists so the interface can be reviewed in a browser with realistic data.
 *
 *   node scripts/preview-server.js [port]
 */

const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const RENDERER = path.join(ROOT, 'src', 'renderer');
const PORT = Number(process.argv[2] || process.env.PORT || 4173);
// Loopback by default: /api/invoke can drive the whole service layer, so the
// server must not be reachable from the network unless it is asked for.
const HOST = process.env.PREVIEW_HOST || '127.0.0.1';
// Every request must carry this token. It is written into the served HTML, so
// the page can call the API but a random host on the LAN cannot.
const TOKEN = crypto.randomBytes(16).toString('hex');

const { createPlatform } = require(path.join(ROOT, 'src/main/platform'));
const { Logger } = require(path.join(ROOT, 'src/main/logger'));
const { Settings } = require(path.join(ROOT, 'src/main/settings'));
const { Journal } = require(path.join(ROOT, 'src/main/journal'));
const { BackupService } = require(path.join(ROOT, 'src/main/backup'));
const { TweakEngine } = require(path.join(ROOT, 'src/main/optimizer/engine'));
const { SessionManager } = require(path.join(ROOT, 'src/main/optimizer/session'));
const { listBackgroundApps } = require(path.join(ROOT, 'src/main/optimizer/background'));
const { buildCatalog, sanitizeCustomGame } = require(path.join(ROOT, 'src/main/optimizer/catalog'));
const { findMinecraftProcess } = require(path.join(ROOT, 'src/main/optimizer/processUtil'));
const { MinecraftService } = require(path.join(ROOT, 'src/main/games/minecraft'));
const { ValorantService } = require(path.join(ROOT, 'src/main/games/valorant'));
const { toUserMessage } = require(path.join(ROOT, 'src/main/util/errors'));

const DATA = path.join(os.tmpdir(), 'fps-optimizer-preview');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};

async function createServices() {
  fs.rmSync(DATA, { recursive: true, force: true });
  const logger = new Logger({ file: path.join(DATA, 'logs', 'preview.log') });
  await logger.init();
  const platform = createPlatform({ kind: 'sim', logger, simRoot: path.join(DATA, 'sim') });
  await platform.ready();
  const settings = new Settings({ file: path.join(DATA, 'settings.json'), logger });
  await settings.load();
  const journal = new Journal({ file: path.join(DATA, 'journal.json'), logger });
  await journal.ensure();
  const backup = new BackupService({ root: path.join(DATA, 'backups'), logger });
  const valorant = new ValorantService({ platform, backup, logger });
  const engine = new TweakEngine({
    platform,
    journal,
    logger,
    getGpuTargets: async () => {
      const status = await valorant.status();
      return status.gameExe ? [{ path: status.gameExe }] : [];
    },
  });
  const minecraft = new MinecraftService({ platform, backup, logger });
  const session = new SessionManager({ platform, settings, logger, snapshotFile: path.join(DATA, 'active-session.json') });
  return { logger, platform, settings, journal, backup, engine, minecraft, valorant, session };
}

const BRIDGE = path.join(__dirname, 'preview-bridge.js');

async function main() {
  const services = await createServices();
  const { logger, platform, settings, engine, minecraft, valorant, session } = services;
  let lastMinecraft = null;

  const handlers = {
    'app:info': async () => ({
      name: 'FPS Optimizer',
      version: '0.1.0',
      electron: 'tarayıcı önizleme',
      platform: 'sim',
      platformLabel: 'Simülasyon',
      isAdmin: await platform.isAdmin(),
      sys: await platform.getSysInfo(),
      userData: DATA,
      logFile: logger.file,
      isPackaged: false,
    }),
    'app:openUserData': async () => true,
    'app:openLogs': async () => true,
    'app:relaunchElevated': async () => ({ ok: true, simulated: true }),
    'app:confirm': async (_p) => true,
    'window:nav': async () => true,
    'window:minimize': async () => true,
    'window:maximize': async () => true,
    'window:close': async () => true,

    'dashboard:data': async () => ({
      score: await engine.score(),
      sys: await platform.getSysInfo(),
      tweaks: await engine.statusAll(),
      session: session.getState(),
      detected: null,
      auto: settings.get('auto'),
      isAdmin: await platform.isAdmin(),
      platform: 'sim',
    }),
    'tweaks:list': async () => ({ tweaks: await engine.statusAll(), categories: engine.categories(), isAdmin: await platform.isAdmin() }),
    'tweaks:status': async (id) => engine.status(id),
    'tweaks:apply': async (id) => engine.apply(id),
    'tweaks:revert': async (id) => engine.revert(id),
    'tweaks:applyRecommended': async () => engine.applyRecommended(),
    'tweaks:revertAll': async () => engine.revertAll(),

    'auto:get': async () => settings.get('auto'),
    'auto:startTest': async () => ({ ok: true, games: platform.sim.games }),
    'auto:simulate': async (gameId) => {
      if (gameId === null || gameId === undefined) await platform.sim.stopAllGames();
      else await platform.sim.startGame(gameId);
      return { ok: true };
    },
    'auto:set': async (patch) => settings.set('auto', patch || {}),
    'session:stop': async () => session.stop('manual'),
    'auto:simulateEvent': async (type) => {
      if (type === 'start') return session.start({ id: 'valorant', name: 'Valorant', kind: 'fps' }, { pid: 6001, name: 'VALORANT-Win64-Shipping.exe' });
      return session.stop('simulated');
    },
    'background:list': async () => listBackgroundApps(platform, settings.get('auto').backgroundApps),
    'background:save': async (names) => (await settings.set('auto', { backgroundApps: Array.isArray(names) ? names : [] })).backgroundApps,
    'background:kill': async (names) => ({ ok: true, closed: await session.closeBackground(names) }),
    'games:list': async () => ({
      catalog: buildCatalog(settings.get('auto').customGames),
      running: null,
      session: session.getState(),
    }),
    'games:addCustom': async (raw) => {
      const game = sanitizeCustomGame(raw);
      if (!game) throw new Error('Oyun adı ve en az bir .exe dosya adı gerekli.');
      const cfg = settings.get('auto');
      await settings.set('auto', {
        customGames: [...cfg.customGames.filter((g) => g.name !== game.name), { name: game.name, processes: game.processes }],
      });
      return { ok: true, game };
    },
    'games:removeCustom': async (name) => {
      const cfg = settings.get('auto');
      await settings.set('auto', { customGames: cfg.customGames.filter((g) => g.name !== name) });
      return { ok: true };
    },

    'minecraft:scan': async () => {
      lastMinecraft = await minecraft.scan();
      return lastMinecraft;
    },
    'minecraft:detail': async (id) => minecraft.detail(id),
    'minecraft:applyPreset': async ({ id, presetId, opts }) => minecraft.applyPreset(id, presetId, opts || {}),
    'minecraft:applyJvm': async ({ id, ramMb, gc }) => minecraft.applyJvm(id, { ramMb, gc }),
    'minecraft:installMods': async ({ id, slugs }) => minecraft.installMods(id, slugs),
    'minecraft:restore': async ({ id, backupId }) => minecraft.restore(id, backupId),
    'minecraft:listBackups': async (id) => minecraft.listBackups(id),

    'valorant:status': async () => valorant.status(),
    'valorant:applyPreset': async (presetId) => valorant.applyPreset(presetId),
    'valorant:listBackups': async () => valorant.listBackups(),
    'valorant:restore': async (backupId) => valorant.restore(backupId),

    'logs:list': async () => logger.list(300),
    'logs:clear': async () => {
      await logger.clear();
      return true;
    },
    'system:restorePoint': async () => platform.createRestorePoint(),
    'system:cleanTemp': async () => platform.cleanTemp(),
    'system:flushDns': async () => {
      await platform.flushDns();
      return { ok: true };
    },
    'system:findJava': async () => platform.findJava(),
    'system:findMinecraft': async () => findMinecraftProcess(platform),
    'settings:get': async () => settings.getAll(),
    'settings:set': async ({ key, patch }) => settings.set(key, patch || {}),
  };

  logger.info('FPS Optimizer 0.1.0 arayüz önizlemesi (simülasyon) başlatıldı.');

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');

    if (req.method === 'POST' && url.pathname === '/api/invoke') {
      const provided = req.headers['x-fpsopt-preview-token'];
      if (provided !== TOKEN) {
        res.statusCode = 403;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ __error: 'Yetkisiz istek.' }));
        return;
      }
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 1e6) req.destroy();
      });
      req.on('end', async () => {
        let payload = null;
        try {
          payload = body ? JSON.parse(body) : null;
        } catch {
          payload = null;
        }
        const channel = payload && payload.channel;
        const handler = handlers[channel];
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        if (!handler) {
          res.end(JSON.stringify({ __error: `Bilinmeyen istek: ${channel}` }));
          return;
        }
        try {
          res.end(JSON.stringify(await handler(payload.payload)));
        } catch (err) {
          logger.warn(`${channel}: ${err.message}`);
          res.end(JSON.stringify({ __error: toUserMessage(err), userFacing: Boolean(err.userFacing) }));
        }
      });
      return;
    }

    if (url.pathname === '/index.html' || url.pathname === '/' || url.pathname === '/preview.js') {
      // The preview injects a browser bridge so the Electron preload API is
      // emulated with plain HTTP calls to /api/invoke.
      if (url.pathname === '/preview.js') {
        res.setHeader('Content-Type', MIME['.js']);
        fs.createReadStream(BRIDGE).pipe(res);
        return;
      }
      const html = fs.readFileSync(path.join(RENDERER, 'index.html'), 'utf8');
      // The packaged app forbids renderer network access entirely; the
      // preview needs same-origin requests to reach the local API.
      const previewHtml = html
        .replace("connect-src 'none'", "connect-src 'self'")
        .replace('</head>', `    <meta name="fpsopt-preview-token" content="${TOKEN}" />\n  </head>`)
        .replace('</body>', '    <script src="/preview.js"></script>\n  </body>');
      res.setHeader('Content-Type', MIME['.html']);
      res.end(previewHtml);
      return;
    }

    const filePath = url.pathname === '/' ? '/index.html' : url.pathname;
    const target = path.join(RENDERER, path.normalize(filePath).replace(/^(\.\.[/\\])+/, ''));
    if (!target.startsWith(RENDERER) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
      res.statusCode = 404;
      res.end('Bulunamadı');
      return;
    }
    res.setHeader('Content-Type', MIME[path.extname(target)] || 'application/octet-stream');
    fs.createReadStream(target).pipe(res);
  });

  server.listen(PORT, HOST, () => {
    console.log(`Önizleme hazır: http://localhost:${PORT} (dinlenen adres: ${HOST}:${PORT})`);
    if (HOST !== '127.0.0.1' && HOST !== 'localhost') {
      console.log('Uyarı: önizleme ağdan erişilebilir. Yalnızca geliştirme için kullanın.');
    }
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
