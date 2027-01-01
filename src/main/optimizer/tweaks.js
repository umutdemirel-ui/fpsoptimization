'use strict';

const { PLANS } = require('../platform/win');

/**
 * Catalogue of system tweaks.
 *
 * Every tweak declares what it changes, how risky it is and whether it is
 * part of the recommended set. Registry tweaks are pure data; the engine
 * reads, writes and reverts them generically. The remaining kinds (`power`,
 * `usb`, `nagle`, `gpuPref`, `action`) are implemented in engine.js.
 *
 * `autoSafe` marks tweaks that the automatic game mode may apply for the
 * duration of a play session.
 */

const CATEGORIES = [
  { id: 'oyun', label: 'Oyun', description: 'Windows oyun özellikleri ve kayıt' },
  { id: 'guc', label: 'Güç', description: 'Güç planı ve enerji yönetimi' },
  { id: 'gpu', label: 'Ekran Kartı', description: 'Grafik zamanlama ve GPU seçimi' },
  { id: 'girdi', label: 'Girdi', description: 'Fare ve klavye davranışı' },
  { id: 'ag', label: 'Ağ', description: 'Ağ gecikmesi ve paketleme' },
  { id: 'sistem', label: 'Sistem', description: 'Arka plan, bildirim ve bakım' },
];

const RISK_LABELS = { low: 'Düşük risk', medium: 'Orta risk', high: 'Yüksek risk' };

const TWEAKS = [
  {
    id: 'game.gameMode',
    category: 'oyun',
    title: 'Oyun Modu',
    description: "Windows Oyun Modu'nu açar. Oyun çalışırken arka plan görevlerini ve güncellemeleri sınırlar.",
    effect: 'Orta',
    risk: 'low',
    admin: false,
    recommended: true,
    autoSafe: true,
    kind: 'reg',
    values: [{ hive: 'HKCU', key: 'Software\\Microsoft\\GameBar', name: 'AutoGameModeEnabled', type: 'REG_DWORD', value: 1 }],
  },
  {
    id: 'game.dvrOff',
    category: 'oyun',
    title: 'Game DVR ve arka plan kaydını kapat',
    description: 'Oyun çubuğunun arka planda video kaydı almasını engeller. Kayıt özelliğini kullanmıyorsanız FPS kaybını önler.',
    effect: 'Orta',
    risk: 'low',
    admin: true,
    recommended: true,
    kind: 'reg',
    values: [
      { hive: 'HKCU', key: 'System\\GameConfigStore', name: 'GameDVR_Enabled', type: 'REG_DWORD', value: 0 },
      { hive: 'HKLM', key: 'SOFTWARE\\Policies\\Microsoft\\Windows\\GameDVR', name: 'AllowGameDVR', type: 'REG_DWORD', value: 0 },
    ],
  },
  {
    id: 'game.gameBarOff',
    category: 'oyun',
    title: "Xbox Game Bar'ı kapat",
    description: 'Oyun çubuğu katmanını devre dışı bırakır. Bazı oyunlarda takılma ve FPS düşüşüne yol açabilir.',
    effect: 'Düşük',
    risk: 'low',
    admin: false,
    recommended: false,
    kind: 'reg',
    values: [
      { hive: 'HKCU', key: 'Software\\Microsoft\\GameBar', name: 'ShowStartupPanel', type: 'REG_DWORD', value: 0 },
      { hive: 'HKCU', key: 'Software\\Microsoft\\GameBar', name: 'UseNexusForGameBarEnabled', type: 'REG_DWORD', value: 0 },
    ],
  },
  {
    id: 'game.mmcssPriority',
    category: 'oyun',
    title: 'Oyunlara yüksek iş parçacığı önceliği',
    description: "Windows'un multimedya zamanlayıcısında oyunlara ayrılan önceliği yükseltir.",
    effect: 'Düşük',
    risk: 'low',
    admin: true,
    recommended: true,
    kind: 'reg',
    values: [
      { hive: 'HKLM', key: 'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Games\\Task', name: 'Priority', type: 'REG_DWORD', value: 6 },
      { hive: 'HKLM', key: 'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Games\\Task', name: 'GPU Priority', type: 'REG_DWORD', value: 8 },
      { hive: 'HKLM', key: 'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Games\\Task', name: 'Scheduling Category', type: 'REG_SZ', value: 'High' },
      { hive: 'HKLM', key: 'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile\\Games\\Task', name: 'SFIO Priority', type: 'REG_SZ', value: 'High' },
    ],
  },
  {
    id: 'power.highPerformance',
    category: 'guc',
    title: 'Yüksek Performans güç planı',
    description: 'İşlemci ve ekran kartının güç tasarrufu için hız düşürmesini engeller. Elektrik tüketimi artar.',
    effect: 'Yüksek',
    risk: 'low',
    admin: true,
    recommended: true,
    autoSafe: true,
    kind: 'power',
    plan: PLANS.high,
  },
  {
    id: 'power.ultimatePerformance',
    category: 'guc',
    title: 'Maksimum Performans güç planı',
    description: 'Windows\'un gizli "Maksimum Performans" planını oluşturur ve etkinleştirir. Dizüstü bilgisayarlarda pil ömrünü belirgin biçimde azaltır.',
    effect: 'Yüksek',
    risk: 'medium',
    admin: true,
    recommended: false,
    kind: 'power',
    plan: PLANS.ultimate,
    create: true,
  },
  {
    id: 'power.usbSuspendOff',
    category: 'guc',
    title: 'USB seçici askıya almayı kapat',
    description: 'USB aygıtlarının güç tasarrufu için uyumasını engeller. Fare ve klavyede küçük gecikme dalgalanmalarını azaltabilir.',
    effect: 'Düşük',
    risk: 'medium',
    admin: true,
    recommended: false,
    kind: 'usb',
  },
  {
    id: 'gpu.preference',
    category: 'gpu',
    title: 'Oyunlar için yüksek performanslı GPU',
    description: 'Bulunan oyun ve Java çalıştırılabilir dosyaları için Windows grafik tercihini "Yüksek performans" olarak ayarlar. Çift ekran kartlı dizüstülerde önemlidir.',
    effect: 'Değişken',
    risk: 'low',
    admin: false,
    recommended: true,
    kind: 'gpuPref',
  },
  {
    id: 'game.hags',
    category: 'gpu',
    title: 'Donanım hızlandırmalı GPU zamanlama',
    description: 'Ekran kartı zamanlamasını işlemciden GPU\'ya taşır. Etkisi donanıma göre değişir: bazı sistemlerde FPS artar, bazılarında azalır. Yeniden başlatma gerektirir.',
    effect: 'Değişken',
    risk: 'medium',
    admin: true,
    reboot: true,
    recommended: false,
    kind: 'reg',
    values: [{ hive: 'HKLM', key: 'SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers', name: 'HwSchMode', type: 'REG_DWORD', value: 2 }],
  },
  {
    id: 'input.mouseAccelOff',
    category: 'girdi',
    title: 'Fare ivmelenmesini kapat',
    description: '"Fare hassasiyetini artır" seçeneğini kapatır. Nişan alma tutarlılığı için FPS oyunlarında standarttır.',
    effect: 'Girdi',
    risk: 'low',
    admin: false,
    recommended: true,
    autoSafe: true,
    kind: 'reg',
    values: [
      { hive: 'HKCU', key: 'Control Panel\\Mouse', name: 'MouseSpeed', type: 'REG_DWORD', value: 0 },
      { hive: 'HKCU', key: 'Control Panel\\Mouse', name: 'MouseThreshold1', type: 'REG_DWORD', value: 0 },
      { hive: 'HKCU', key: 'Control Panel\\Mouse', name: 'MouseThreshold2', type: 'REG_DWORD', value: 0 },
    ],
  },
  {
    id: 'net.nagleOff',
    category: 'ag',
    title: 'Nagle algoritmasını kapat',
    description: 'Küçük ağ paketlerinin biriktirilmesini engeller. Etkisi bağlantıya göre değişir; çoğu oyunda fark azdır.',
    effect: 'Düşük',
    risk: 'medium',
    admin: true,
    recommended: false,
    kind: 'nagle',
  },
  {
    id: 'net.flushDns',
    category: 'ag',
    title: 'DNS önbelleğini temizle',
    description: 'Çözümlenmiş adres önbelleğini sıfırlar. Bağlantı sorunlarında yardımcı olur; FPS üzerinde etkisi yoktur.',
    effect: 'Bakım',
    risk: 'low',
    admin: false,
    recommended: false,
    kind: 'action',
    action: 'flushDns',
  },
  {
    id: 'sys.notificationsOff',
    category: 'sistem',
    title: 'Bildirimleri sessize al',
    description: 'Masaüstü bildirimlerini kapatır. Otomatik modda yalnızca oyun sırasında uygulanır ve oyun kapanınca geri alınır.',
    effect: 'Düşük',
    risk: 'low',
    admin: false,
    recommended: true,
    autoSafe: true,
    sessionOnly: true,
    kind: 'reg',
    values: [
      {
        hive: 'HKCU',
        key: 'Software\\Microsoft\\Windows\\CurrentVersion\\Notifications\\Settings',
        name: 'NOC_GLOBAL_SETTING_TOASTS_ENABLED',
        type: 'REG_DWORD',
        value: 0,
      },
    ],
  },
  {
    id: 'sys.backgroundAppsOff',
    category: 'sistem',
    title: 'Arka plan uygulamalarını kapat',
    description: 'Mağaza uygulamalarının arka planda çalışmasını engeller. Bellek ve işlemci kullanımını azaltır.',
    effect: 'Düşük',
    risk: 'low',
    admin: true,
    recommended: true,
    kind: 'reg',
    values: [
      { hive: 'HKCU', key: 'Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications', name: 'GlobalUserDisabled', type: 'REG_DWORD', value: 1 },
      { hive: 'HKLM', key: 'SOFTWARE\\Policies\\Microsoft\\Windows\\AppPrivacy', name: 'LetAppsRunInBackground', type: 'REG_DWORD', value: 2 },
    ],
  },
  {
    id: 'sys.visualEffects',
    category: 'sistem',
    title: 'Görsel efektleri azalt',
    description: 'Pencere ve görev çubuğu animasyonlarını kapatır. Zayıf bilgisayarlarda masaüstü akıcılığını artırır. Tam etki için oturumu kapatıp açın.',
    effect: 'Düşük',
    risk: 'low',
    admin: false,
    relogin: true,
    recommended: false,
    kind: 'reg',
    values: [
      { hive: 'HKCU', key: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects', name: 'VisualFXSetting', type: 'REG_DWORD', value: 2 },
      { hive: 'HKCU', key: 'Control Panel\\Desktop', name: 'DragFullWindows', type: 'REG_SZ', value: '0' },
      { hive: 'HKCU', key: 'Control Panel\\Desktop', name: 'MenuShowDelay', type: 'REG_SZ', value: '0' },
      { hive: 'HKCU', key: 'Control Panel\\Desktop\\WindowMetrics', name: 'MinAnimate', type: 'REG_SZ', value: '0' },
      { hive: 'HKCU', key: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'TaskbarAnimations', type: 'REG_DWORD', value: 0 },
      { hive: 'HKCU', key: 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced', name: 'ListviewShadow', type: 'REG_DWORD', value: 0 },
    ],
  },
  {
    id: 'sys.tempClean',
    category: 'sistem',
    title: 'Geçici dosyaları temizle',
    description:
      'Temp klasöründeki 24 saatten eski dosyaları siler. Yeni dosyalar, başka programların kullandığı dosyalar ve uygulamanın kendi klasörleri korunur. Bu işlem geri alınamaz.',
    effect: 'Bakım',
    risk: 'medium',
    admin: false,
    recommended: false,
    kind: 'action',
    action: 'cleanTemp',
  },
];

function getTweak(id) {
  return TWEAKS.find((t) => t.id === id) || null;
}

function publicMeta(tweak) {
  return {
    id: tweak.id,
    category: tweak.category,
    title: tweak.title,
    description: tweak.description,
    effect: tweak.effect,
    risk: tweak.risk,
    riskLabel: RISK_LABELS[tweak.risk] || tweak.risk,
    admin: Boolean(tweak.admin),
    reboot: Boolean(tweak.reboot),
    relogin: Boolean(tweak.relogin),
    recommended: Boolean(tweak.recommended),
    autoSafe: Boolean(tweak.autoSafe),
    sessionOnly: Boolean(tweak.sessionOnly),
    kind: tweak.kind,
  };
}

module.exports = { TWEAKS, CATEGORIES, RISK_LABELS, getTweak, publicMeta };
