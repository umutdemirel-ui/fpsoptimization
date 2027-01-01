'use strict';

/**
 * Thin wrapper around the preload bridge.
 *
 * Every main-process handler returns either the payload or
 * `{ __error: "..." }` on failure, so all calls funnel through `call()` and
 * either resolve with data or throw an Error whose message is safe to show.
 */
(function () {
  const fallback = new Error('Köprü yüklenemedi.');

  function bridge() {
    return window.fps && typeof window.fps.invoke === 'function' ? window.fps : null;
  }

  async function call(channel, payload) {
    const api = bridge();
    if (!api) throw fallback;
    const result = await api.invoke(channel, payload);
    if (result && typeof result === 'object' && Object.prototype.hasOwnProperty.call(result, '__error')) {
      const err = new Error(result.__error || 'Bilinmeyen hata.');
      err.userFacing = Boolean(result.userFacing);
      throw err;
    }
    return result;
  }

  function on(channel, callback) {
    const api = bridge();
    if (!api) return () => {};
    return api.on(channel, callback);
  }

  window.api = call;
  window.apiOn = on;
  window.isDemo = () => Boolean(bridge() && bridge().demo);
})();
