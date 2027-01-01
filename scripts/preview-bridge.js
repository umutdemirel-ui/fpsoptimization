'use strict';

/*
 * Browser bridge for scripts/preview-server.js.
 *
 * It exposes the same `window.fps` object as src/preload/preload.js, but
 * forwards every call to the local preview server instead of Electron IPC.
 */
(function () {
  const listeners = new Map();

  /** Token injected into the served HTML; the preview API rejects requests without it. */
  function previewToken() {
    const meta = document.querySelector('meta[name="fpsopt-preview-token"]');
    return meta ? meta.getAttribute('content') || '' : '';
  }

  async function invoke(channel, payload) {
    try {
      const res = await fetch('/api/invoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-FPSOPT-Preview-Token': previewToken() },
        body: JSON.stringify({ channel, payload }),
      });
      if (!res.ok) return { __error: `Sunucu hatası: HTTP ${res.status}` };
      return await res.json();
    } catch (err) {
      return { __error: `Bağlantı hatası: ${err.message}` };
    }
  }

  function on(channel, callback) {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel).add(callback);
    return () => {
      const set = listeners.get(channel);
      if (set) set.delete(callback);
    };
  }

  window.fps = { invoke, on, demo: true, platform: 'win32', preview: true };
})();
