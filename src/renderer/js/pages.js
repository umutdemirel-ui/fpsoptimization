'use strict';

/* Page controllers. Each page exposes `load()` and re-renders its own DOM. */
(function () {
  const api = (channel, payload) => window.api(channel, payload);
  const ui = window.ui;
  const pages = {};

  let currentPage = 'panel';

  const state = {
    info: null,
    dashboard: null,
    tweaks: [],
    categories: [],
    tweakFilter: 'onerilen',
    minecraft: null,
    mcSelected: null,
    mcDetail: null,
    valorant: null,
    auto: null,
    games: [],
    background: [],
    session: null,
    liveTick: null,
  };

  const settingsCache = {
    general: null,
    minecraft: null,
  };

  // ------------------------------------------------------------------ helpers

  function setText(sel, text) {
    const node = ui.$(sel);
    if (node) node.textContent = text == null ? '—' : String(text);
  }

  function adminBanner(host, isAdmin) {
    if (!host) return;
    if (isAdmin) {
      host.innerHTML = '';
      return;
    }
    host.innerHTML = `
      <div class="banner warn">
        <span class="ico">🔒</span>
        <div><b>Yönetici hakları yok.</b> Sistem geneli ayarlar (Game DVR politikası, ağ, güç planı) uygulanamaz.
        <div class="btn-row" style="margin-top: 8px"><button class="btn small primary" data-elevate>Yönetici olarak yeniden başlat</button></div></div>
      </div>`;
    const btn = host.querySelector('[data-elevate]');
    if (btn) btn.addEventListener('click', () => app.elevate());
  }

  function sessionCard(session) {
    const host = ui.$('#session-card-wrap');
    if (!host) return;
    if (!session || !session.active) {
      const detected = state.dashboard && state.dashboard.detected;
      host.innerHTML = `
        <div class="card session-card">
          <span class="pill ${state.dashboard && state.dashboard.auto.enabled ? 'ok' : 'muted'}">
            <span class="dot"></span> ${state.dashboard && state.dashboard.auto.enabled ? 'Otomatik mod açık' : 'Otomatik mod kapalı'}
          </span>
          <div class="grow">
            <div class="title" style="font-weight: 600">${detected ? `${ui.esc(detected.game.name)} algılandı` : 'Oyun bekleniyor'}</div>
            <div class="desc muted small">${detected ? 'Oturum başlatılıyor…' : 'Oyun başladığında optimizasyonlar otomatik uygulanır ve oyun kapanınca geri alınır.'}</div>
          </div>
          <button class="btn small ghost" data-goto="otomatik">Ayarları aç</button>
        </div>`;
    } else {
      host.innerHTML = `
        <div class="card session-card">
          <span class="pulse"></span>
          <div class="grow">
            <div class="title" style="font-weight: 600">${ui.esc(session.game.name)} · ${ui.duration(session.durationMs)}</div>
            <div class="desc muted small">${ui.esc(session.processName || '')} · ${ui.esc((session.actions || []).join(' · ') || 'etkin')}</div>
          </div>
          <button class="btn small danger" data-stop-session>Oturumu bitir</button>
        </div>`;
      if (currentPage === 'otomatik') pages.otomatik.renderLive(session);
    }
    const goto = host.querySelector('[data-goto]');
    if (goto) goto.addEventListener('click', () => app.nav(goto.dataset.goto));
    const stop = host.querySelector('[data-stop-session]');
    if (stop)
      stop.addEventListener('click', async () => {
        await ui.task('stop', () => api('session:stop'));
        await pages.panel.load();
      });
  }

  function renderScore(score) {
    const circle = ui.$('#ring-fg');
    const value = ui.$('#score-value');
    const line = ui.$('#score-line');
    if (!circle || !value) return;
    const pct = Math.max(0, Math.min(100, Number(score && score.percent) || 0));
    const circumference = 276.5;
    circle.style.transition = 'stroke-dashoffset 0.5s ease';
    circle.setAttribute('stroke-dashoffset', String(circumference - (circumference * pct) / 100));
    circle.setAttribute('stroke', pct >= 80 ? '#22c55e' : pct >= 40 ? '#3b82f6' : '#f59e0b');
    value.textContent = `${pct}%`;
    if (line) {
      line.textContent = `${score.applied}/${score.total} önerilen ayar etkin`;
    }
  }

  // -------------------------------------------------------------------- panel

  pages.panel = {
    async load() {
      const data = await ui.task('dashboard', () => api('dashboard:data'));
      if (!data) return;
      state.dashboard = data;
      state.session = data.session;
      state.auto = data.auto;
      adminBanner(ui.$('#admin-banner'), data.isAdmin);
      const adminPill = ui.$('#admin-pill');
      if (adminPill) adminPill.classList.toggle('hidden', Boolean(data.isAdmin));

      renderScore(data.score);
      sessionCard(data.session);

      const sys = data.sys || {};
      setText('#sys-cpu', sys.cpu ? `${sys.cpu.name} (${sys.cpu.cores}C/${sys.cpu.threads}T)` : '—');
      setText('#sys-gpu', sys.gpu && sys.gpu[0] ? sys.gpu[0].name : '—');
      setText('#sys-ram', sys.memory ? `${ui.mb(sys.memory.totalBytes)} · ${ui.mb(sys.memory.freeBytes)} boş` : '—');
      setText('#sys-display', sys.displays && sys.displays[0] ? `${sys.displays[0].refreshRate} Hz · ${sys.displays[0].resolution}` : '—');
      setText('#sys-power', sys.powerPlan ? sys.powerPlan.name : '—');
      const badge = ui.$('#sys-badge');
      if (badge) {
        badge.textContent = sys.isLaptop ? 'Dizüstü' : 'Masaüstü';
        badge.className = `pill ${sys.isLaptop ? 'warn' : 'info'}`;
      }

      const chip = ui.$('#chip-os');
      if (chip) chip.textContent = sys.os ? `${sys.os.caption} · ${sys.os.build}` : '—';
      const chipCpu = ui.$('#chip-cpu');
      if (chipCpu) chipCpu.textContent = sys.cpu ? sys.cpu.name : '—';
      const chipGpu = ui.$('#chip-gpu');
      if (chipGpu) chipGpu.textContent = sys.gpu && sys.gpu[0] ? sys.gpu[0].name : '—';

      const modePill = ui.$('#mode-pill');
      if (modePill) {
        modePill.textContent = data.platform === 'sim' ? 'Simülasyon modu' : 'Windows';
        modePill.className = `pill ${data.platform === 'sim' ? 'warn' : 'info'}`;
      }
      const dot = ui.$('#auto-dot');
      if (dot) dot.style.display = data.auto.enabled ? 'block' : 'none';

      await Promise.all([pages.panel.loadMinecraftQuick(), pages.panel.loadValorantQuick()]);
    },

    async loadMinecraftQuick() {
      const host = ui.$('#mc-quick');
      if (!host) return;
      host.innerHTML = '<div class="skeleton" style="width: 60%; margin: 8px 0"></div>';
      try {
        const scan = await api('minecraft:scan');
        state.minecraft = scan;
        setText('#mc-count', `${scan.instances.length} profil`);
        if (!scan.instances.length) {
          host.innerHTML = `<div class="empty">Minecraft kurulumu bulunamadı.<br /><span class="small">Oyunu bir launcher ile en az bir kez başlatın.</span></div>`;
          return;
        }
        const rows = scan.instances
          .slice(0, 4)
          .map(
            (inst) => `
            <div class="list-item">
              <div class="grow">
                <div class="title">${ui.esc(inst.name)} <span class="pill muted">${ui.esc(inst.launcherName)}</span></div>
                <div class="desc">${ui.esc(inst.loaderLabel)}${inst.gameVersion ? ` · ${ui.esc(inst.gameVersion)}` : ''} · ${inst.modCount} mod · ${ui.mb(inst.jvm.ramMb ? inst.jvm.ramMb * 1024 * 1024 : 0)}</div>
              </div>
              <button class="btn small" data-open="${ui.esc(inst.id)}">Aç</button>
            </div>`
          )
          .join('');
        host.innerHTML = rows;
        ui.$$('[data-open]', host).forEach((btn) =>
          btn.addEventListener('click', () => {
            state.mcSelected = btn.dataset.open;
            app.nav('minecraft');
          })
        );
      } catch (err) {
        host.innerHTML = `<div class="empty">${ui.esc(err.message)}</div>`;
      }
    },

    async loadValorantQuick() {
      const host = ui.$('#val-quick');
      if (!host) return;
      host.innerHTML = '<div class="skeleton" style="width: 60%; margin: 8px 0"></div>';
      try {
        const val = await api('valorant:status');
        state.valorant = val;
        const badge = ui.$('#val-quick-badge');
        if (badge) {
          badge.textContent = val.installed ? (val.running ? 'Çalışıyor' : 'Kurulu') : 'Kurulu değil';
          badge.className = `pill ${val.installed ? (val.running ? 'warn' : 'ok') : 'muted'}`;
        }
        if (!val.installed) {
          host.innerHTML = `<div class="empty">Valorant kurulumu bulunamadı.</div>`;
          return;
        }
        host.innerHTML = `
          <div class="title" style="font-weight: 600; margin-bottom: 6px">Hızlı ön ayar</div>
          <div class="btn-row">
            ${(val.presets || [])
              .map((p) => `<button class="btn small" data-val-preset="${ui.esc(p.id)}">${ui.esc(p.label)}</button>`)
              .join('')}
            <button class="btn small ghost" data-goto="valorant">Detaylar</button>
          </div>
          <div class="meta small muted-2" style="margin-top: 9px">${ui.esc(val.configPath || 'Ayar dosyası bulunamadı')}</div>`;
        ui.$$('[data-val-preset]', host).forEach((btn) =>
          btn.addEventListener('click', async () => {
            const result = await ui.task('valorant', () => api('valorant:applyPreset', btn.dataset.valPreset));
            if (result) ui.toast(`Valorant: ${result.changes.length} ayar güncellendi.`, 'success');
          })
        );
        const goto = host.querySelector('[data-goto]');
        if (goto) goto.addEventListener('click', () => app.nav('valorant'));
      } catch (err) {
        host.innerHTML = `<div class="empty">${ui.esc(err.message)}</div>`;
      }
    },
  };

  // ------------------------------------------------------------- optimizasyon

  function tweakRow(item) {
    const stateClass = item.applied ? 'on' : 'off';
    const riskPill =
      item.risk === 'medium' ? ui.pill('Orta risk', 'warn') : item.risk === 'high' ? ui.pill('Yüksek risk', 'bad') : ui.pill('Düşük risk', 'ok');
    const adminPill = item.admin ? ui.pill('Yönetici', 'muted') : '';
    const rebootPill = item.reboot ? ui.pill('Yeniden başlatma', 'warn') : item.relogin ? ui.pill('Oturum yenileme', 'muted') : '';
    const action = item.kind === 'action';
    const disabled = !item.available ? 'disabled' : '';
    return `
      <div class="tweak" data-tweak="${ui.esc(item.id)}">
        <span class="state ${stateClass}"></span>
        <div class="body">
          <div class="title">${ui.esc(item.title)} ${riskPill} ${adminPill} ${rebootPill}</div>
          <div class="desc">${ui.esc(item.description)}</div>
          <div class="detail">${ui.esc(item.detail || '')}</div>
        </div>
        <div class="actions">
          ${
            action
              ? `<button class="btn small" data-run ${disabled}>${ui.esc(item.title.split(' ')[0])}</button>`
              : item.applied
              ? `<button class="btn small ghost" data-revert ${disabled}>Geri al</button>`
              : `<button class="btn small primary" data-apply ${disabled}>Uygula</button>`
          }
        </div>
      </div>`;
  }

  pages.optimizasyon = {
    async load() {
      const data = await ui.task('tweaks', () => api('tweaks:list'));
      if (!data) return;
      state.tweaks = data.tweaks;
      state.categories = data.categories;
      pages.optimizasyon.render(data);
    },

    render(data) {
      const list = ui.$('#tweak-list');
      const tabs = ui.$('#tweak-tabs');
      if (!list || !tabs) return;
      const applied = state.tweaks.filter((t) => t.applied).length;
      const recommended = state.tweaks.filter((t) => t.recommended && t.kind !== 'action');
      const recommendedApplied = recommended.filter((t) => t.applied).length;
      setText('#tw-applied', `${applied}`);
      setText('#tw-applied-foot', `${recommendedApplied}/${recommended.length} önerilen`);
      setText('#tw-env', state.dashboard && state.dashboard.platform === 'sim' ? 'Simülasyon' : 'Windows');
      setText('#tw-admin', data.isAdmin ? 'Var' : 'Yok');
      const bar = ui.$('#tw-bar');
      if (bar) bar.style.width = `${recommended.length ? Math.round((recommendedApplied / recommended.length) * 100) : 0}%`;

      const filters = [
        { id: 'onerilen', label: 'Önerilen' },
        ...state.categories.map((c) => ({ id: c.id, label: c.label })),
        { id: 'hepsi', label: 'Tümü' },
      ];
      tabs.innerHTML = filters
        .map((f) => `<button data-filter="${f.id}" class="${state.tweakFilter === f.id ? 'active' : ''}">${ui.esc(f.label)}</button>`)
        .join('');
      ui.$$('[data-filter]', tabs).forEach((btn) =>
        btn.addEventListener('click', () => {
          state.tweakFilter = btn.dataset.filter;
          pages.optimizasyon.render(data);
        })
      );

      let items = state.tweaks;
      if (state.tweakFilter === 'onerilen') items = items.filter((t) => t.recommended);
      else if (state.tweakFilter !== 'hepsi') items = items.filter((t) => t.category === state.tweakFilter);

      list.innerHTML = items.length ? items.map(tweakRow).join('') : '<div class="empty">Bu kategoride ayar yok.</div>';

      ui.$$('[data-tweak]', list).forEach((row) => {
        const id = row.dataset.tweak;
        const apply = row.querySelector('[data-apply]');
        const revert = row.querySelector('[data-revert]');
        const run = row.querySelector('[data-run]');
        if (apply) apply.addEventListener('click', () => pages.optimizasyon.act('tweaks:apply', id, 'Ayar uygulandı.'));
        if (revert) revert.addEventListener('click', () => pages.optimizasyon.act('tweaks:revert', id, 'Ayar geri alındı.'));
        if (run) run.addEventListener('click', () => pages.optimizasyon.act('tweaks:apply', id, 'İşlem tamamlandı.'));
      });
    },

    async act(channel, id, okMessage) {
      const result = await ui.task(channel, () => api(channel, id));
      if (result) {
        ui.toast(result.message ? `${okMessage} ${result.message}` : okMessage, 'success');
        await pages.optimizasyon.load();
        if (pages.panel && state.dashboard) pages.panel.load();
      }
    },
  };

  // ------------------------------------------------------------------ otomatik

  async function loadAuto() {
    const auto = await api('auto:get');
    state.auto = auto;
    const toggle = ui.$('#auto-enabled');
    if (toggle) toggle.checked = Boolean(auto.enabled);
    ui.$$('[data-auto]').forEach((input) => {
      const key = input.dataset.auto;
      if (key === 'killBackground' || key === 'notificationsOff' || key === 'powerPlan') input.checked = Boolean(auto[key]);
    });
    const priority = ui.$('#auto-priority');
    if (priority) priority.value = auto.priority;
    const poll = ui.$('#auto-poll');
    if (poll) poll.value = auto.pollMs;
    const dot = ui.$('#auto-dot');
    if (dot) dot.style.display = auto.enabled ? 'block' : 'none';
  }

  async function saveAuto(patch) {
    const auto = await ui.task('auto:set', () => api('auto:set', patch));
    if (auto) {
      state.auto = auto;
      const dot = ui.$('#auto-dot');
      if (dot) dot.style.display = auto.enabled ? 'block' : 'none';
    }
    return auto;
  }

  async function loadBackground() {
    const list = await ui.task('bg', () => api('background:list'));
    if (!list) return;
    state.background = list;
    const host = ui.$('#bg-list');
    if (!host) return;
    setText('#bg-count', `${list.length} uygulama`);
    if (!list.length) {
      host.innerHTML = '<div class="empty">Arka plan uygulaması bulunamadı.</div>';
      return;
    }
    host.innerHTML = list
      .map(
        (app) => `
        <label class="list-item" style="cursor: pointer">
          <input type="checkbox" data-bg="${ui.esc(app.name)}" ${app.selected || app.suggested ? 'checked' : ''} />
          <div class="grow">
            <div class="title">${ui.esc(app.label)} ${app.suggested ? ui.pill('önerilen', 'info') : ''}</div>
            <div class="desc">${ui.esc(app.name)}${app.count > 1 ? ` · ${app.count} süreç` : ''}</div>
          </div>
          <span class="pill muted">${ui.esc(app.memLabel)}</span>
        </label>`
      )
      .join('');
  }

  async function loadGames() {
    const data = await ui.task('games', () => api('games:list'));
    if (!data) return;
    state.games = data.catalog;
    state.session = data.session;
    const host = ui.$('#game-list');
    if (!host) return;
    host.innerHTML = state.games
      .map(
        (game) => `
        <div class="list-item">
          <div class="grow">
            <div class="title">${ui.esc(game.name)} ${game.custom ? ui.pill('özel', 'info') : ''}</div>
            <div class="desc mono">${ui.esc(game.processes.join(', '))}</div>
          </div>
          ${data.running && data.running.game.id === game.id ? ui.pill('çalışıyor', 'ok') : ''}
          ${game.custom ? `<button class="btn small ghost" data-remove-game="${ui.esc(game.name)}">Kaldır</button>` : ''}
        </div>`
      )
      .join('');
    ui.$$('[data-remove-game]', host).forEach((btn) =>
      btn.addEventListener('click', async () => {
        await ui.task('remove', () => api('games:removeCustom', btn.dataset.removeGame));
        await loadGames();
      })
    );
  }

  function renderLive(session) {
    state.session = session;
    const host = ui.$('#live-session');
    const pill = ui.$('#live-pill');
    if (!host || !pill) return;
    if (!session || !session.active) {
      pill.className = 'pill muted';
      pill.textContent = 'bekleniyor';
      host.innerHTML = 'Şu anda algılanan oyun yok. Oyunu başlattığınızda burada görünecek.';
      return;
    }
    pill.className = 'pill ok';
    pill.textContent = 'etkin';
    host.innerHTML = `
      <div class="session-card" style="margin-bottom: 8px">
        <span class="pulse"></span>
        <div class="grow">
          <div class="title" style="font-weight: 600">${ui.esc(session.game.name)} · ${ui.duration(session.durationMs)}</div>
          <div class="desc muted small">${ui.esc(session.processName || 'Oyun çalışıyor')} · ${(session.problems || []).length ? ui.esc(session.problems.length + ' uyarı') : 'sorun yok'}</div>
        </div>
        <button class="btn small danger" data-stop-session>Oturumu bitir</button>
      </div>
      <div class="chips">${(session.actions || []).map((a) => `<span class="chip ok">${ui.esc(a)}</span>`).join('')}</div>`;
    const stopButton = host.querySelector('[data-stop-session]');
    if (stopButton)
      stopButton.addEventListener('click', async () => {
        const result = await ui.task('stop', () => api('session:stop'));
        if (result) renderLive(result);
      });
  }

  pages.otomatik = {
    async load() {
      await loadAuto();
      await Promise.all([loadBackground(), loadGames()]);
      renderLive(state.session);
      const banner = ui.$('#page-otomatik .banner');
      void banner;

      const toggle = ui.$('#auto-enabled');
      if (toggle)
        toggle.onchange = async () => {
          await saveAuto({ enabled: toggle.checked });
          ui.toast(toggle.checked ? 'Otomatik oyun modu açıldı.' : 'Otomatik oyun modu kapatıldı.', 'success');
        };
      ui.$$('[data-auto]').forEach((input) => {
        input.onchange = async () => {
          await saveAuto({ [input.dataset.auto]: input.checked });
        };
      });
      const priority = ui.$('#auto-priority');
      if (priority) priority.onchange = () => saveAuto({ priority: priority.value });
      const poll = ui.$('#auto-poll');
      if (poll)
        poll.onchange = () => {
          const value = Math.max(1000, Math.min(10000, Number(poll.value) || 2000));
          poll.value = String(value);
          saveAuto({ pollMs: value });
        };

      const save = ui.$('#btn-bg-save');
      if (save)
        save.onclick = async () => {
          const names = ui.$$('[data-bg]').filter((c) => c.checked).map((c) => c.dataset.bg);
          const saved = await ui.task('bg', () => api('background:save', names));
          if (saved) ui.toast(`${saved.length} uygulama kaydedildi.`, 'success');
          await loadBackground();
        };
      const kill = ui.$('#btn-bg-kill');
      if (kill)
        kill.onclick = async () => {
          const names = ui.$$('[data-bg]').filter((c) => c.checked).map((c) => c.dataset.bg);
          if (!names.length) return ui.toast('Önce uygulama seçin.', 'warn');
          const ok = await ui.confirm(`${names.length} uygulamayı şimdi kapatmak istiyor musunuz?`, {
            title: 'Uygulamaları kapat',
            detail: 'Kaydedilmemiş çalışmalarınız kaybolabilir. Sistem süreçleri ve anti-cheat korunur.',
            confirmLabel: 'Kapat',
          });
          if (!ok) return;
          const result = await ui.task('kill', () => api('background:kill', names));
          if (result) ui.toast(`${result.closed.length} süreç kapatıldı.`, 'success');
          await loadBackground();
        };
      const suggested = ui.$('#bg-suggested');
      if (suggested)
        suggested.onchange = () => {
          if (!suggested.checked) return;
          ui.$$('[data-bg]').forEach((box) => {
            if (state.background.find((b) => b.name === box.dataset.bg && b.suggested)) box.checked = true;
          });
        };
      const addGame = ui.$('#btn-add-game');
      if (addGame) addGame.onclick = addCustomGame;

      const isSim = state.dashboard && state.dashboard.platform === 'sim';
      for (const sel of ['#sim-controls', '#sim-note']) {
        const node = ui.$(sel);
        if (node) node.classList.toggle('hidden', !isSim);
      }
      ui.$$('[data-sim]').forEach((btn) =>
        btn.addEventListener('click', async () => {
          const result = await ui.task('sim', () => api('auto:simulateEvent', btn.dataset.sim));
          if (result) {
            renderLive(result);
            ui.toast(btn.dataset.sim === 'start' ? 'Simüle edilen oturum başladı.' : 'Simüle edilen oturum geri alındı.', 'info');
          }
        })
      );
    },
  };

  function addCustomGame() {
    const body = document.createElement('div');
    body.innerHTML = `
      <label class="field">Oyun adı<input type="text" data-name placeholder="Örn. Apex Legends" /></label>
      <label class="field">İşlem adları (virgülle)<input type="text" data-exes placeholder="r5apex.exe" /></label>
      <p class="small muted-2">Görev Yöneticisi > Ayrıntılar bölümünde oyunun .exe adını görebilirsiniz.</p>`;
    ui.modal({
      title: 'Oyun ekle',
      body,
      confirmLabel: 'Ekle',
      onConfirm: async (root) => {
        const name = root.querySelector('[data-name]').value.trim();
        const processes = ui.parseExeList(root.querySelector('[data-exes]').value);
        if (!name || !processes.length) {
          ui.toast('Oyun adı ve en az bir .exe adı gerekli.', 'warn');
          return false;
        }
        const result = await ui.task('add', () => api('games:addCustom', { name, processes }));
        if (result) {
          ui.toast(`${result.game.name} eklendi.`, 'success');
          await loadGames();
        }
        return true;
      },
    });
  }

  // ----------------------------------------------------------------- minecraft

  function instanceRow(inst) {
    const selected = state.mcSelected === inst.id ? 'background: rgba(59,130,246,0.10); border-radius: 9px;' : '';
    return `
      <div class="list-item" data-inst="${ui.esc(inst.id)}" style="cursor: pointer; ${selected}">
        <div class="grow">
          <div class="title">${ui.esc(inst.name)}</div>
          <div class="desc">${ui.esc(inst.launcherName)} · ${ui.esc(inst.loaderLabel)}${inst.gameVersion ? ` · ${ui.esc(inst.gameVersion)}` : ''}</div>
          <div class="meta">${inst.modCount} mod · RAM ${ui.esc(inst.jvm.ramLabel)} ${inst.hasOptions ? '· options.txt' : ''} ${inst.hasLunarSettings ? '· Lunar ayarları' : ''}</div>
        </div>
        ${inst.running ? ui.pill('oyun açık', 'warn') : inst.launcherRunning ? ui.pill('launcher açık', 'warn') : ''}
      </div>`;
  }

  function renderMcDetail(detail) {
    const host = ui.$('#mc-detail');
    if (!host) return;
    if (!detail) {
      host.innerHTML = 'Bir profil seçin.';
      return;
    }
    const inst = detail;
    const presets = (inst.presets || [])
      .map(
        (p) => `
        <div class="list-item">
          <div class="grow"><div class="title">${ui.esc(p.label)}</div><div class="desc">${ui.esc(p.description)}</div></div>
          <button class="btn small primary" data-preset="${ui.esc(p.id)}">Uygula</button>
        </div>`
      )
      .join('');

    const summary = (inst.summary || [])
      .map((s) => `<div class="stat-line"><span>${ui.esc(s.label)}</span><b>${ui.esc(s.display)}</b></div>`)
      .join('');

    const modList = inst.mods && inst.mods.available
      ? inst.mods.mods
          .map(
            (m) => `
            <label class="list-item" style="cursor: ${m.blocked ? 'not-allowed' : 'pointer'}; opacity: ${m.blocked ? 0.5 : 1}">
              <input type="checkbox" data-mod="${ui.esc(m.slug)}" ${m.selected && !m.installed ? 'checked' : ''} ${m.blocked || m.installed ? 'disabled' : ''} />
              <div class="grow">
                <div class="title">${ui.esc(m.name)} ${m.installed ? ui.pill('kurulu', 'ok') : ''} ${m.blocked ? ui.pill('uyumsuz', 'warn') : ''}</div>
                <div class="desc">${ui.esc(m.description || '')}</div>
              </div>
            </label>`
          )
          .join('')
      : `<div class="empty">${ui.esc((inst.mods && inst.mods.reason) || 'Mod önerisi yok.')}</div>`;

    const backups = (inst.backups || [])
      .slice(0, 8)
      .map(
        (b) => `
        <div class="list-item">
          <div class="grow"><div class="title">${ui.esc(b.label)}</div><div class="desc">${ui.esc(b.tag)} · ${ui.relTime(b.createdAt)} · ${ui.fmtBytes(b.size)}</div></div>
          <button class="btn small ghost" data-restore="${ui.esc(b.id)}" data-file="${ui.esc(b.file)}">Geri yükle</button>
        </div>`
      )
      .join('');

    const rec = inst.recommendation;
    host.innerHTML = `
      <div class="card-head"><h2>${ui.esc(inst.name)}</h2><span class="spacer"></span>${inst.hasOptions ? ui.pill('options.txt', 'info') : ''}</div>
      <div class="meta small muted-2 mono" style="margin-bottom: 10px">${ui.esc(inst.gameDir)}</div>
      ${inst.running || inst.launcherRunning ? `<div class="alert-inline">Oyun veya launcher açıkken ayarlar değiştirilemez.</div>` : ''}

      <div class="tabs" style="margin-top: 12px" id="mc-tabs">
        <button data-mctab="preset" class="active">Grafik ön ayarı</button>
        <button data-mctab="jvm">RAM / JVM</button>
        <button data-mctab="mods">Modlar</button>
        <button data-mctab="backup">Yedekler</button>
      </div>

      <div data-mcpane="preset">
        <div class="grid" style="margin-bottom: 10px">
          <label class="field">FPS sınırı
            <select id="mc-fps-cap-sel">
              ${(inst.fpsCapOptions || []).map((o) => `<option value="${o.id}">${ui.esc(o.label)}</option>`).join('')}
            </select>
          </label>
          <label class="field">Özel FPS (yalnızca "Özel değer" seçiliyse)
            <input type="number" id="mc-fps-custom" min="10" max="260" value="${(inst.refreshRate || 120) + 24}" />
          </label>
        </div>
        <div class="list">${presets}</div>
        <div class="divider"></div>
        <div class="card-head"><h2 style="font-size: 13px">Mevcut ayarlar</h2></div>
        ${summary || '<div class="empty">options.txt bulunamadı.</div>'}
      </div>

      <div data-mcpane="jvm" class="hidden">
        <p class="small muted-2">${rec ? ui.esc(rec.reason) : ''}</p>
        <div class="form-row">
          <label class="field">Bellek (MB)
            <input type="number" id="mc-ram" min="1024" max="32768" step="512" value="${inst.jvm.ramMb || (rec ? rec.ramMb : 4096)}" style="width: 150px" />
          </label>
          <label class="inline small"><input type="checkbox" id="mc-gc" checked /> G1GC bayrakları</label>
          <button class="btn small primary" id="mc-jvm-save">Uygula</button>
        </div>
        <div class="meta small mono muted-2" style="margin-top: 10px">${ui.esc(inst.jvm.args || 'JVM argümanı yok')}</div>
        ${
          inst.jvm.editable
            ? ''
            : '<div class="alert-inline">Bu launcher için JVM ayarları otomatik düzenlenemiyor; launcher içinden değiştirin.</div>'
        }
      </div>

      <div data-mcpane="mods" class="hidden">
        <p class="small muted-2">Önerilen performans modları Modrinth üzerinden indirilir ve SHA-512 ile doğrulanır.</p>
        <div class="list">${modList}</div>
        ${
          inst.mods && inst.mods.available
            ? `<div class="btn-row" style="margin-top: 10px"><button class="btn small primary" id="mc-mods-install">Seçilenleri kur</button></div>`
            : ''
        }
      </div>

      <div data-mcpane="backup" class="hidden">
        ${backups || '<div class="empty">Henüz yedek yok.</div>'}
      </div>`;

    ui.$$('[data-mctab]', host).forEach((tab) =>
      tab.addEventListener('click', () => {
        ui.$$('[data-mctab]', host).forEach((t) => t.classList.toggle('active', t === tab));
        ui.$$('[data-mcpane]', host).forEach((pane) => pane.classList.toggle('hidden', pane.dataset.mcpane !== tab.dataset.mctab));
      })
    );

    ui.$$('[data-preset]', host).forEach((btn) =>
      btn.addEventListener('click', async () => {
        const capSel = ui.$('#mc-fps-cap-sel');
        const customFps = ui.$('#mc-fps-custom');
        const result = await ui.task('preset', () =>
          api('minecraft:applyPreset', {
            id: inst.id,
            presetId: btn.dataset.preset,
            opts: { fpsCap: capSel ? capSel.value : 'refresh', customFps: customFps ? Number(customFps.value) : undefined },
          })
        );
        if (result) {
          ui.toast(`${result.changes.length + result.lunarChanges.length} ayar uygulandı.`, 'success');
          await pages.minecraft.select(inst.id);
        }
      })
    );

    const jvmSave = ui.$('#mc-jvm-save');
    if (jvmSave)
      jvmSave.addEventListener('click', async () => {
        const ramMb = Number(ui.$('#mc-ram').value);
        const gc = ui.$('#mc-gc').checked;
        const result = await ui.task('jvm', () => api('minecraft:applyJvm', { id: inst.id, ramMb, gc }));
        if (result) {
          ui.toast(`JVM güncellendi: ${result.ramMb} MB.`, 'success');
          await pages.minecraft.select(inst.id);
        }
      });

    const install = ui.$('#mc-mods-install');
    if (install)
      install.addEventListener('click', async () => {
        const slugs = ui.$$('[data-mod]', host).filter((c) => c.checked && !c.disabled).map((c) => c.dataset.mod);
        if (!slugs.length) return ui.toast('Kurulacak mod seçilmedi.', 'warn');
        const ok = await ui.confirm(`${slugs.length} mod indirilip kurulacak. Devam edilsin mi?`, {
          title: 'Mod kurulumu',
          detail: 'Modrinth üzerinden indirilir. Oyun ve launcher kapalı olmalı.',
          confirmLabel: 'Kur',
        });
        if (!ok) return;
        const result = await ui.task('mods', () => api('minecraft:installMods', { id: inst.id, slugs }));
        if (result) {
          const installed = result.results.filter((r) => r.status === 'installed').length;
          const skipped = result.results.filter((r) => r.status !== 'installed');
          ui.toast(`${installed} mod kuruldu${skipped.length ? `, ${skipped.length} atlandı` : ''}.`, installed ? 'success' : 'warn');
          await pages.minecraft.select(inst.id);
        }
      });

    ui.$$('[data-restore]', host).forEach((btn) =>
      btn.addEventListener('click', async () => {
        const ok = await ui.confirm('Bu yedek geri yüklensin mi?', { title: 'Yedeği geri yükle', confirmLabel: 'Geri yükle' });
        if (!ok) return;
        const result = await ui.task('restore', () => api('minecraft:restore', { id: inst.id, backupId: btn.dataset.restore }));
        if (result) {
          ui.toast('Yedek geri yüklendi.', 'success');
          await pages.minecraft.select(inst.id);
        }
      })
    );
  }

  pages.minecraft = {
    async select(id) {
      state.mcSelected = id;
      if (!state.minecraft) return;
      ui.$$('[data-inst]').forEach((row) => {
        const on = row.dataset.inst === id;
        row.style.background = on ? 'rgba(59,130,246,0.10)' : '';
        row.style.borderRadius = on ? '9px' : '';
      });
      const host = ui.$('#mc-detail');
      if (host) host.innerHTML = '<div class="skeleton" style="margin: 12px 0"></div>';
      const detail = await ui.task('detail', () => api('minecraft:detail', id));
      if (detail) {
        state.mcDetail = detail;
        renderMcDetail(detail);
      }
    },

    async load(force) {
      const host = ui.$('#mc-instances');
      if (host && force !== false) host.innerHTML = '<div class="skeleton" style="margin: 10px 0"></div>';
      let scan = state.minecraft;
      if (force !== false) {
        scan = await ui.task('scan', () => api('minecraft:scan'));
        if (!scan) return;
        state.minecraft = scan;
      }
      if (!scan) return;
      setText('#mc-instance-count', `${scan.instances.length} profil`);
      const launchers = ui.$('#mc-launchers');
      if (launchers) {
        launchers.innerHTML = (scan.launchers || [])
          .filter((l) => l.found)
          .map((l) => `<span class="chip ${l.running ? 'warn' : 'ok'}">${ui.esc(l.name)} · ${l.count}</span>`)
          .join('') || '<span class="chip">Launcher bulunamadı</span>';
      }
      if (!scan.instances.length) {
        if (host)
          host.innerHTML = `<div class="empty">Minecraft profili bulunamadı.<br /><span class="small">Oyunu bir kez başlatıp "Yeniden tara"yı deneyin.</span></div>`;
        const detail = ui.$('#mc-detail');
        if (detail) detail.innerHTML = '';
        return;
      }
      if (host) {
        host.innerHTML = scan.instances.map(instanceRow).join('');
        ui.$$('[data-inst]', host).forEach((row) => row.addEventListener('click', () => pages.minecraft.select(row.dataset.inst)));
      }
      const selected = state.mcSelected && scan.instances.some((i) => i.id === state.mcSelected) ? state.mcSelected : scan.instances[0].id;
      await pages.minecraft.select(selected);
    },
  };

  // ----------------------------------------------------------------- valorant

  pages.valorant = {
    async load() {
      const val = await ui.task('valorant', () => api('valorant:status'));
      if (!val) return;
      state.valorant = val;
      const pill = ui.$('#val-state');
      if (pill) {
        pill.textContent = !val.installed ? 'Kurulu değil' : val.running ? 'Oyun açık' : 'Hazır';
        pill.className = `pill ${!val.installed ? 'muted' : val.running ? 'warn' : 'ok'}`;
      }
      const banner = ui.$('#val-banner');
      if (banner) {
        banner.innerHTML = val.installed
          ? ''
          : `<div class="banner warn"><span class="ico">⚠️</span><div>Valorant ayar dosyası bulunamadı. Oyunu bir kez başlatın.</div></div>`;
      }

      const presets = ui.$('#val-presets');
      if (presets) {
        presets.innerHTML = (val.presets || [])
          .map(
            (p) => `
            <div class="list-item">
              <div class="grow"><div class="title">${ui.esc(p.label)}</div><div class="desc">${ui.esc(p.description)}</div></div>
              <button class="btn small primary" data-preset="${ui.esc(p.id)}" ${val.running ? 'disabled' : ''}>Uygula</button>
            </div>`
          )
          .join('');
        ui.$$('[data-preset]', presets).forEach((btn) =>
          btn.addEventListener('click', async () => {
            const result = await ui.task('val', () => api('valorant:applyPreset', btn.dataset.preset));
            if (result) {
              ui.toast(`${result.changes.length} ayar güncellendi.`, 'success');
              await pages.valorant.load();
            }
          })
        );
      }

      const summary = ui.$('#val-summary');
      if (summary) {
        summary.innerHTML = (val.summary || [])
          .map((s) => `<div class="stat-line"><span>${ui.esc(s.label)}</span><b>${ui.esc(s.display)}</b></div>`)
          .join('') || '<div class="empty">Ayar okunamadı.</div>';
      }
      setText('#val-config', val.configPath || '—');
      setText('#val-install', val.installPath || '—');
      const notes = ui.$('#val-notes');
      if (notes) notes.innerHTML = (val.notes || []).map((n) => `<li>${ui.esc(n)}</li>`).join('');

      const backups = await ui.task('valb', () => api('valorant:listBackups'));
      const host = ui.$('#val-backups');
      if (host) {
        host.innerHTML = (backups || []).length
          ? backups
              .slice(0, 8)
              .map(
                (b) => `
              <div class="list-item">
                <div class="grow"><div class="title">${ui.esc(b.tag)}</div><div class="desc">${ui.relTime(b.createdAt)} · ${ui.fmtBytes(b.size)}</div></div>
                <button class="btn small ghost" data-restore="${ui.esc(b.id)}">Geri yükle</button>
              </div>`
              )
              .join('')
          : 'Yedek yok.';
        ui.$$('[data-restore]', host).forEach((btn) =>
          btn.addEventListener('click', async () => {
            const result = await ui.task('valr', () => api('valorant:restore', btn.dataset.restore));
            if (result) {
              ui.toast('Yedek geri yüklendi.', 'success');
              await pages.valorant.load();
            }
          })
        );
      }
    },
  };

  // ------------------------------------------------------------------- sistem

  pages.sistem = {
    async load() {
      const info = await ui.task('info', () => api('app:info'));
      if (!info) return;
      state.info = info;
      const sys = info.sys || {};
      const kpis = ui.$('#sys-kpis');
      if (kpis) {
        const gpu = sys.gpu && sys.gpu[0] ? sys.gpu[0] : null;
        kpis.innerHTML = `
          <div class="card kpi"><span class="label">İşlemci</span><span class="value" style="font-size: 15px">${ui.esc(sys.cpu ? sys.cpu.name : '—')}</span><span class="foot">${sys.cpu ? `${sys.cpu.cores} çekirdek / ${sys.cpu.threads} iş parçacığı` : ''}</span></div>
          <div class="card kpi"><span class="label">Ekran kartı</span><span class="value" style="font-size: 15px">${ui.esc(gpu ? gpu.name : '—')}</span><span class="foot">${gpu && gpu.vramBytes ? `${ui.mb(gpu.vramBytes)} VRAM` : ''} ${ui.esc(gpu && gpu.driverVersion ? `· sürücü ${gpu.driverVersion}` : '')}</span></div>
          <div class="card kpi"><span class="label">Bellek</span><span class="value">${sys.memory ? ui.mb(sys.memory.totalBytes) : '—'}</span><span class="foot">${sys.memory ? `${ui.mb(sys.memory.freeBytes)} boş` : ''}</span></div>
          <div class="card kpi"><span class="label">Ekran</span><span class="value">${sys.displays && sys.displays[0] ? `${sys.displays[0].refreshRate} Hz` : '—'}</span><span class="foot">${sys.displays && sys.displays[0] ? ui.esc(sys.displays[0].resolution) : ''}</span></div>`;
      }
      const table = ui.$('#sys-table');
      if (table) {
        const rows = [
          ['Bilgisayar', sys.computerName],
          ['İşletim sistemi', sys.os ? `${sys.os.caption} (${sys.os.build})` : '—'],
          ['Mimari', sys.os ? sys.os.arch : '—'],
          ['Güç planı', sys.powerPlan ? sys.powerPlan.name : '—'],
          ['Tür', sys.isLaptop ? 'Dizüstü' : 'Masaüstü'],
          ['Disk', (sys.disks || []).map((d) => `${d.name} (${d.mediaType || '—'}, ${ui.fmtBytes(d.sizeBytes)})`).join(', ') || '—'],
          ['Java', info.sys && info.sys.java ? info.sys.java : '—'],
        ];
        table.innerHTML = `<table><tbody>${rows
          .map(([k, v]) => `<tr><td style="width: 190px" class="muted-2">${ui.esc(k)}</td><td>${ui.esc(v == null ? '—' : v)}</td></tr>`)
          .join('')}</tbody></table>`;
      }
      const java = ui.$('#java-list');
      if (java) {
        const list = await ui.task('java', () => api('system:findJava'));
        java.innerHTML = (list || []).length
          ? list.map((j) => `<div class="list-item"><div class="grow"><div class="title">Java ${ui.esc(j.version || '')}</div><div class="desc mono">${ui.esc(j.path)}</div></div></div>`).join('')
          : 'Java bulunamadı.';
      }
      const appInfo = ui.$('#app-info');
      if (appInfo) {
        appInfo.innerHTML = `
          <div class="stat-line"><span>Uygulama</span><b>${ui.esc(info.name)} ${ui.esc(info.version)}</b></div>
          <div class="stat-line"><span>Electron</span><b>${ui.esc(info.electron || '—')}</b></div>
          <div class="stat-line"><span>Platform</span><b>${ui.esc(info.platformLabel || info.platform)}</b></div>
          <div class="stat-line"><span>Yönetici</span><b>${info.isAdmin ? 'Evet' : 'Hayır'}</b></div>
          <div class="stat-line"><span>Veri klasörü</span><b class="mono small">${ui.esc(info.userData)}</b></div>`;
      }
    },
  };

  // ------------------------------------------------------------------- gunluk

  pages.gunluk = {
    addLine(entry) {
      const view = ui.$('#log-view');
      if (!view) return;
      const node = ui.el('div', 'log-line');
      node.innerHTML = `<span class="time">${ui.time(entry.at)}</span><span class="lvl ${ui.esc(entry.level)}">${ui.esc(entry.level)}</span><span class="msg">${ui.esc(entry.message)}</span>`;
      view.prepend(node);
      while (view.childElementCount > 600) view.lastElementChild.remove();
    },

    async load() {
      const list = await ui.task('logs', () => api('logs:list'));
      const view = ui.$('#log-view');
      if (!view) return;
      ui.clear(view);
      (list || []).slice().reverse().forEach((entry) => pages.gunluk.addLine(entry));
      if (!list || !list.length) view.innerHTML = '<div class="log-line"><span class="msg muted-2">Günlük boş.</span></div>';
      const open = ui.$('#btn-open-logs');
      if (open) open.onclick = () => api('app:openLogs');
      const clear = ui.$('#btn-clear-logs');
      if (clear)
        clear.onclick = async () => {
          await api('logs:clear');
          ui.clear(view);
        };
    },
  };

  // ------------------------------------------------------------------ ayarlar

  pages.ayarlar = {
    async load() {
      const info = await ui.task('info', () => api('app:info'));
      if (info) {
        state.info = info;
        const pill = ui.$('#admin-state');
        if (pill) {
          pill.textContent = info.isAdmin ? 'Yönetici' : 'Yönetici değil';
          pill.className = `pill ${info.isAdmin ? 'ok' : 'warn'}`;
        }
      }
      const settings = await ui.task('settings', () => api('settings:get'));
      if (!settings) return;
      settingsCache.general = settings.general;
      settingsCache.minecraft = settings.minecraft;
      ui.$$('[data-general]').forEach((input) => {
        input.checked = Boolean(settings.general[input.dataset.general]);
        input.onchange = async () => {
          const value = await ui.task('set', () => api('settings:set', { key: 'general', patch: { [input.dataset.general]: input.checked } }));
          if (value) ui.toast('Ayar kaydedildi.', 'success');
        };
      });
      const cap = ui.$('#mc-fps-cap');
      if (cap) {
        cap.value = settings.minecraft.fpsCap;
        cap.onchange = async () => {
          await api('settings:set', { key: 'minecraft', patch: { fpsCap: cap.value } });
          ui.toast('FPS sınırı tercihi kaydedildi.', 'success');
        };
      }
      const custom = ui.$('#mc-custom-fps');
      if (custom) {
        custom.value = settings.minecraft.customFps;
        custom.onchange = async () => {
          const value = Math.max(10, Math.min(260, Number(custom.value) || 144));
          custom.value = String(value);
          await api('settings:set', { key: 'minecraft', patch: { customFps: value } });
        };
      }
      ui.$$('[data-mc]').forEach((input) => {
        input.checked = Boolean(settings.minecraft[input.dataset.mc]);
        input.onchange = async () => {
          await api('settings:set', { key: 'minecraft', patch: { [input.dataset.mc]: input.checked } });
          ui.toast('Ayar kaydedildi.', 'success');
        };
      });
      const elevate = ui.$('#btn-elevate');
      if (elevate) elevate.onclick = () => app.elevate();
      const openData = ui.$('#btn-open-data');
      if (openData) openData.onclick = () => api('app:openUserData');
    },
  };

  pages.otomatik.renderLive = renderLive;
  window.updateSessionCard = (session) => sessionCard(session);
  window.setCurrentPage = (page) => {
    currentPage = page;
  };
  window.pages = pages;
  window.pageState = state;
})();
