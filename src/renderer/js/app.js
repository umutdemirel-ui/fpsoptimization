'use strict';

/* Application shell: navigation, global actions, live events. */
(function () {
  const ui = window.ui;
  const pages = window.pages;

  const TITLES = {
    panel: ['Panel', 'Genel durum ve hızlı işlemler'],
    optimizasyon: ['Sistem optimizasyonu', 'Geri alınabilir Windows ve oyun ayarları'],
    otomatik: ['Otomatik oyun modu', 'Oyun algılama, arka plan yönetimi'],
    minecraft: ['Minecraft', "Launcher'lar, options.txt, JVM ve modlar"],
    valorant: ['Valorant', 'Grafik ayarları (dosya tabanlı)'],
    sistem: ['Sistem bilgisi', 'Donanım ve uygulama bilgileri'],
    gunluk: ['Günlük', 'Yapılan işlemlerin kaydı'],
    ayarlar: ['Ayarlar', 'Uygulama tercihleri'],
  };

  let current = 'panel';
  let liveTimer = null;

  async function nav(page) {
    if (!TITLES[page]) page = 'panel';
    current = page;
    ui.$$('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${page}`));
    ui.$$('[data-nav]').forEach((btn) => btn.classList.toggle('active', btn.dataset.nav === page));
    if (window.setCurrentPage) window.setCurrentPage(page);
    const [title, sub] = TITLES[page];
    const titleNode = ui.$('#page-title');
    const subNode = ui.$('#page-sub');
    if (titleNode) titleNode.textContent = title;
    if (subNode) subNode.textContent = sub;
    ui.$('#content').scrollTop = 0;
    window.api('window:nav', page).catch(() => {});
    try {
      if (pages[page] && typeof pages[page].load === 'function') await pages[page].load();
    } catch (err) {
      ui.error(err);
    }
  }

  async function elevate() {
    const ok = await ui.confirm('Uygulama yönetici olarak yeniden başlatılsın mı?', {
      title: 'Yönetici olarak yeniden başlat',
      detail: 'Tüm sistem ayarlarını uygulayabilmek için Windows bir onay penceresi gösterecek.',
      confirmLabel: 'Yeniden başlat',
    });
    if (!ok) return;
    const result = await ui.task('elevate', () => window.api('app:relaunchElevated'));
    if (result && result.simulated) ui.toast('Simülasyon modunda zaten yönetici.', 'info');
    else if (result && result.ok) ui.toast('Uygulama yeniden başlatılıyor…', 'success');
  }

  function bindGlobal() {
    ui.$$('[data-nav]').forEach((btn) => btn.addEventListener('click', () => nav(btn.dataset.nav)));

    const refresh = ui.$('#btn-refresh');
    if (refresh)
      refresh.addEventListener('click', async () => {
        await nav(current);
        ui.toast('Yenilendi.', 'info', 1800);
      });

    const applyRecommended = ui.$('#btn-apply-recommended');
    if (applyRecommended)
      applyRecommended.addEventListener('click', async () => {
        const ok = await ui.confirm('Önerilen tüm ayarlar uygulanacak. Devam edilsin mi?', {
          title: 'Önerilenleri uygula',
          detail: 'Her ayarın önceki değeri kaydedilir ve tek tıkla geri alınabilir.',
          confirmLabel: 'Uygula',
        });
        if (!ok) return;
        const results = await ui.task('apply', () => window.api('tweaks:applyRecommended'));
        if (results) {
          const okCount = results.filter((r) => r.ok).length;
          const failed = results.filter((r) => !r.ok);
          ui.toast(`${okCount} ayar uygulandı${failed.length ? `, ${failed.length} başarısız` : ''}.`, failed.length ? 'warn' : 'success');
          await pages.panel.load();
        }
      });

    const goTweaks = ui.$('#btn-go-tweaks');
    if (goTweaks) goTweaks.addEventListener('click', () => nav('optimizasyon'));

    const quick = {
      '#btn-restore-point': async () => {
        const result = await ui.task('rp', () => window.api('system:restorePoint'));
        if (result) ui.toast(result.message || 'Geri yükleme noktası oluşturuldu.', 'success');
      },
      '#btn-clean-temp': async () => {
        const result = await ui.task('temp', () => window.api('system:cleanTemp'));
        if (result) ui.toast(`${result.removed} öğe silindi, ${ui.fmtBytes(result.freedBytes)} boşaltıldı.`, 'success');
      },
      '#btn-flush-dns': async () => {
        const result = await ui.task('dns', () => window.api('system:flushDns'));
        if (result) ui.toast('DNS önbelleği temizlendi.', 'success');
      },
      '#btn-refresh-mc': async () => {
        const scan = await ui.task('scan', () => window.api('minecraft:scan'));
        if (scan) {
          window.pageState.minecraft = scan;
          ui.toast(`${scan.instances.length} Minecraft profili bulundu.`, 'success');
          await pages.panel.loadMinecraftQuick();
        }
      },
      '#btn-sys-refresh': async () => pages.sistem.load(),
      '#btn-open-logs': () => window.api('app:openLogs'),
      '#btn-clear-logs': async () => {
        await window.api('logs:clear');
        const view = ui.$('#log-view');
        if (view) view.replaceChildren();
        ui.toast('Günlük temizlendi.', 'info');
      },
    };
    for (const [sel, handler] of Object.entries(quick)) {
      const node = ui.$(sel);
      if (node) node.addEventListener('click', handler);
    }

    const applyAll = ui.$('#btn-tweaks-apply-all');
    if (applyAll)
      applyAll.addEventListener('click', async () => {
        const results = await ui.task('apply', () => window.api('tweaks:applyRecommended'));
        if (results) {
          ui.toast(`${results.filter((r) => r.ok).length} ayar uygulandı.`, 'success');
          await pages.optimizasyon.load();
        }
      });
    const revertAll = ui.$('#btn-tweaks-revert-all');
    if (revertAll)
      revertAll.addEventListener('click', async () => {
        const ok = await ui.confirm('Bu araçla yapılan tüm değişiklikler geri alınacak. Devam edilsin mi?', {
          title: 'Tümünü geri al',
          detail: "Her ayar, uygulanmadan önceki değerine döndürülür.",
          confirmLabel: 'Geri al',
        });
        if (!ok) return;
        const results = await ui.task('revert', () => window.api('tweaks:revertAll'));
        if (results) {
          ui.toast(`${results.filter((r) => r.ok).length} ayar geri alındı.`, 'success');
          await pages.optimizasyon.load();
        }
      });

    const mcScan = ui.$('#btn-mc-scan');
    if (mcScan) mcScan.addEventListener('click', () => pages.minecraft.load(true));
  }

  function bindEvents() {
    window.apiOn('log:entry', (entry) => {
      if (entry && entry.level === 'error') ui.toast(entry.message, 'error');
      if (current === 'gunluk') pages.gunluk.addLine(entry);
    });
    window.apiOn('detector:game-start', (payload) => {
      if (payload && payload.game) ui.toast(`${payload.game.name} algılandı, optimizasyon uygulanıyor…`, 'success');
      if (current === 'otomatik' || current === 'panel') refreshLive();
    });
    window.apiOn('detector:game-stop', () => {
      if (current === 'otomatik' || current === 'panel') refreshLive();
    });
    window.apiOn('session:state', (session) => {
      window.pageState.session = session;
      if (typeof window.updateSessionCard === 'function') window.updateSessionCard(session);
      if (current === 'otomatik') refreshLive();
    });
    window.apiOn('auto:update', () => refreshLive());
  }

  async function refreshLive() {
    try {
      const data = await window.api('games:list');
      if (data) {
        window.pageState.session = data.session;
        if (current === 'otomatik') {
          const host = ui.$('#live-session');
          const pill = ui.$('#live-pill');
          const s = data.session;
          if (host && pill) {
            if (!s || !s.active) {
              pill.className = 'pill muted';
              pill.textContent = 'bekleniyor';
              host.textContent = 'Şu anda algılanan oyun yok. Oyunu başlattığınızda burada görünecek.';
            } else {
              pill.className = 'pill ok';
              pill.textContent = 'etkin';
              host.innerHTML = `<div class="session-card"><span class="pulse"></span><div class="grow"><div class="title" style="font-weight: 600">${ui.esc(s.game.name)} · ${ui.duration(s.durationMs)}</div><div class="desc muted small">${ui.esc((s.actions || []).join(' · '))}</div></div></div>`;
            }
          }
        }
      }
    } catch {
      /* ignore */
    }
    const dash = await window.api('dashboard:data').catch(() => null);
    if (dash && typeof window.updateSessionCard === 'function') window.updateSessionCard(dash.session);
  }

  async function boot() {
    if (!window.fps) {
      document.body.innerHTML =
        '<div style="padding:40px;font-family:Segoe UI,sans-serif;color:#e7eefb"><h2>Köprü bulunamadı</h2><p>Uygulama Electron içinde çalıştırılmalıdır (npm start).</p></div>';
      return;
    }
    bindGlobal();
    bindEvents();
    try {
      const settings = await window.api('settings:get');
      const last = settings && settings.ui && settings.ui.lastPage;
      await nav(TITLES[last] ? last : 'panel');
    } catch (err) {
      ui.error(err);
      await nav('panel');
    }
    liveTimer = setInterval(() => {
      // Nothing to refresh while the window is hidden or minimised; the poll
      // triggers a full status sweep in the main process.
      if (document.hidden) return;
      if (current === 'panel' || current === 'otomatik') refreshLive();
    }, 5000);
    if (liveTimer.unref) liveTimer.unref();
  }

  window.app = { nav, elevate };
  document.addEventListener('DOMContentLoaded', boot);
})();
