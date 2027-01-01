'use strict';

/* Small, dependency-free helpers shared by the page modules. */
(function () {
  const ui = {};

  ui.$ = (sel, root) => (root || document).querySelector(sel);
  ui.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  ui.esc = (value) =>
    String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  ui.el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  ui.clear = (node) => {
    if (node) node.replaceChildren();
  };

  ui.mb = (bytes) => {
    const n = Number(bytes) || 0;
    if (n <= 0) return '0 MB';
    const gb = n / 1024 ** 3;
    if (gb >= 1) return `${gb.toFixed(gb >= 10 ? 0 : 1)} GB`;
    return `${Math.round(n / 1024 ** 2)} MB`;
  };

  ui.fmtBytes = (bytes) => {
    const n = Number(bytes) || 0;
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let value = n;
    while (value >= 1024 && i < units.length - 1) {
      value /= 1024;
      i++;
    }
    return `${value.toFixed(value >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
  };

  ui.relTime = (ts) => {
    if (!ts) return '—';
    const diff = Date.now() - Number(ts);
    if (diff < 5000) return 'az önce';
    if (diff < 60000) return `${Math.round(diff / 1000)} sn önce`;
    if (diff < 3600000) return `${Math.round(diff / 60000)} dk önce`;
    if (diff < 86400000) return `${Math.round(diff / 3600000)} sa önce`;
    return new Date(Number(ts)).toLocaleDateString('tr-TR');
  };

  ui.duration = (ms) => {
    const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h) return `${h} sa ${m} dk`;
    if (m) return `${m} dk ${s} sn`;
    return `${s} sn`;
  };

  ui.time = (ts) =>
    new Date(Number(ts) || Date.now()).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  ui.pill = (text, kind) => `<span class="pill ${kind || 'muted'}">${ui.esc(text)}</span>`;

  let toastSeq = 0;
  ui.toast = (message, kind = 'info', timeout = 4200) => {
    const root = ui.$('#toasts');
    if (!root) return;
    const id = `toast-${++toastSeq}`;
    const node = ui.el('div', `toast ${kind}`);
    node.id = id;
    node.innerHTML = `<div>${ui.esc(message)}</div><button class="close" title="Kapat">✕</button>`;
    node.querySelector('.close').addEventListener('click', () => node.remove());
    root.appendChild(node);
    if (timeout) setTimeout(() => node.remove(), timeout);
    return id;
  };

  /** Shows an error the way a user should see it. */
  ui.error = (err) => {
    const message = err && err.message ? err.message : String(err);
    ui.toast(message, 'error', 6500);
    return message;
  };

  let busyCount = 0;
  ui.busy = (on) => {
    busyCount += on ? 1 : -1;
    if (busyCount < 0) busyCount = 0;
    document.body.style.cursor = busyCount ? 'progress' : '';
  };

  /** Wraps a promise so the cursor shows progress and errors become toasts. */
  ui.task = async (label, fn) => {
    ui.busy(true);
    try {
      return await fn();
    } catch (err) {
      ui.error(err);
      return null;
    } finally {
      ui.busy(false);
    }
  };

  ui.modal = ({ title, body, confirmLabel = 'Kaydet', onConfirm, danger = false }) => {
    const root = ui.$('#modal-root');
    const wrap = ui.el('div', 'modal-backdrop');
    const box = ui.el('div', 'modal');
    box.innerHTML = `
      <div class="modal-head"><h3>${ui.esc(title)}</h3></div>
      <div class="modal-body"></div>
      <div class="modal-foot">
        <button class="btn ghost" data-cancel>Vazgeç</button>
        <button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${ui.esc(confirmLabel)}</button>
      </div>`;
    const bodyNode = box.querySelector('.modal-body');
    if (typeof body === 'string') bodyNode.innerHTML = body;
    else if (body) bodyNode.appendChild(body);
    const close = () => wrap.remove();
    box.querySelector('[data-cancel]').addEventListener('click', close);
    box.querySelector('[data-ok]').addEventListener('click', async () => {
      if (!onConfirm) return close();
      const ok = await onConfirm(bodyNode, close);
      if (ok !== false) close();
    });
    wrap.addEventListener('mousedown', (event) => {
      if (event.target === wrap) close();
    });
    document.addEventListener('keydown', function onKey(event) {
      if (event.key === 'Escape') {
        close();
        document.removeEventListener('keydown', onKey);
      }
    });
    wrap.appendChild(box);
    root.appendChild(wrap);
    const first = box.querySelector('input, select, textarea');
    if (first) setTimeout(() => first.focus(), 30);
    return { close, root: bodyNode };
  };

  ui.confirm = async (message, { title = 'Onay', detail, confirmLabel = 'Devam' } = {}) => {
    try {
      return await window.api('app:confirm', { title, message, detail, confirmLabel });
    } catch {
      return false;
    }
  };

  /** Reads a list of .exe names from a text area / comma separated string. */
  ui.parseExeList = (text) =>
    String(text || '')
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter((s) => /\.exe$/i.test(s));

  window.ui = ui;
})();
