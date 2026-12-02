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

contextBridge.exposeInMainWorld('fps', {
  invoke,
  on,
  demo: process.env.FPSOPT_DEMO === '1',
  platform: process.platform,
});
