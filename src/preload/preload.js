'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * The renderer never gets Node.js access. It can only call the channels
 * listed here, which map one-to-one to validated handlers in main.js.
 */
const CHANNELS = new Set([
  'app:info',
  'app:openUserData',
  'app:openLogs',
  'app:relaunchElevated',
  'app:confirm',
  'window:minimize',
  'window:maximize',
  'window:close',
  'window:nav',
  'dashboard:data',
  'tweaks:list',
  'tweaks:status',
  'tweaks:apply',
  'tweaks:revert',
  'tweaks:applyRecommended',
  'tweaks:revertAll',
  'games:list',
  'games:addCustom',
  'games:removeCustom',
  'background:list',
  'background:save',
  'background:kill',
  'auto:get',
  'auto:set',
  'auto:startTest',
  'auto:simulate',
  'auto:simulateEvent',
  'session:stop',
  'minecraft:scan',
  'minecraft:detail',
  'minecraft:applyPreset',
  'minecraft:applyJvm',
  'minecraft:installMods',
  'minecraft:restore',
  'minecraft:listBackups',
  'valorant:status',
  'valorant:applyPreset',
  'valorant:listBackups',
  'valorant:restore',
  'logs:list',
  'logs:clear',
  'system:restorePoint',
  'system:cleanTemp',
  'system:flushDns',
  'system:findJava',
  'system:findMinecraft',
  'settings:get',
  'settings:set',
]);

const EVENTS = new Set([
  'log:entry',
  'log:cleared',
  'detector:game-start',
  'detector:game-stop',
  'session:state',
  'auto:update',
]);

function invoke(channel, payload) {
  if (!CHANNELS.has(channel)) {
    return Promise.resolve({ __error: `Bilinmeyen istek: ${channel}` });
  }
  return ipcRenderer.invoke(channel, payload);
}

function on(channel, callback) {
  if (!EVENTS.has(channel)) return () => {};
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

// A sandboxed preload only gets a small polyfill of `process`, so the values
// the renderer needs are handed over as command-line switches by main.js
// instead of being read from the environment.
const ARGV = Array.isArray(process.argv) ? process.argv.map(String) : [];
const switchValue = (prefix) => {
  const hit = ARGV.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
};

contextBridge.exposeInMainWorld('fps', {
  invoke,
  on,
  demo: ARGV.includes('--fpsopt-demo'),
  platform: switchValue('--fpsopt-platform=') || 'unknown',
});
