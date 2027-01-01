# FPS Optimizer

Windows için, **Minecraft (ve Minecraft tabanlı launcher'lar)** ile **Valorant gibi FPS oyunlarında** kare hızını ve takılmaları iyileştiren masaüstü uygulaması.

Uygulama oyun süreçlerinin belleğine erişmez, kod enjekte etmez, hile/anti-cheat yazılımlarına dokunmaz. Yalnızca:

- oyunların **kendi ayar dosyalarını** (Minecraft `options.txt`, launcher `instance.cfg` / `profile.json` / `minecraftinstance.json`, Valorant `GameUserSettings.ini`),
- **JVM başlatma parametrelerini** (launcher'ın kendi alanları üzerinden),
- **Windows'un kendi ayarlarını** (kayıt defteri, güç planı, işlem önceliği, arka plan uygulamaları)

değiştirir. Her değişiklikten önce dosyanın yedeği alınır, kayıt defteri değerlerinin önceki hâli saklanır ve tek tıkla geri alınabilir.

## İndirme (Windows)

Kurulum dosyası GitHub Releases üzerinde hazır:

**[⬇ FPS-Optimizer-0.1.0-x64.exe](https://github.com/umutdemirel-ui/fpsoptimization/releases/latest)** (~116 MB)

1. Bağlantıdan `FPS-Optimizer-0.1.0-x64.exe` dosyasını indirin.
2. Çalıştırın. Uygulama **imzasız** olduğu için Windows SmartScreen "Windows korumalı bilgisayarınız" uyarısı gösterebilir:
   **Ek bilgi → Yine de çalıştır**.
3. Kurulum kullanıcı hesabına yapılır, yönetici izni istemez. Masaüstü ve Başlat menüsü kısayolu oluşur.
4. İlk açılıştan sonra sistem geneli ayarlar için **Ayarlar → Yönetici olarak yeniden başlat** düğmesini kullanın.

> Yönetici hakları yalnızca kayıt defterinin `HKLM` bölümü, güç planı ve ağ ayarları için gerekir; diğer her şey yönetici olmadan çalışır.

### Alternatif: kaynaktan derleme

```powershell
git clone https://github.com/umutdemirel-ui/fpsoptimization.git
cd fpsoptimization
npm install
npm run build:win      # dist/FPS-Optimizer-0.1.0-x64.exe
# veya kurulum dosyası olmadan:
npm start
```

Her sürümde GitHub Actions (`.github/workflows/build-windows.yml`) testleri çalıştırır, Windows x64 kurulum dosyasını üretir, artifact olarak yükler ve `v0.1.0` sürümüne ekler.

## Ekran görüntüleri

| Panel | Sistem optimizasyonu |
| --- | --- |
| ![Panel](docs/screenshots/panel.png) | ![Sistem optimizasyonu](docs/screenshots/optimizasyon.png) |

| Otomatik oyun modu | Minecraft |
| --- | --- |
| ![Otomatik oyun modu](docs/screenshots/otomatik.png) | ![Minecraft](docs/screenshots/minecraft.png) |

| Valorant | Sistem bilgisi |
| --- | --- |
| ![Valorant](docs/screenshots/valorant.png) | ![Sistem bilgisi](docs/screenshots/sistem.png) |

> Görüntüler simülasyon modunda alınmıştır. Hiçbir gerçek sistem ayarı değiştirilmemiştir.

## Özellikler

### Otomatik oyun modu
- Bilinen oyunların süreçlerini izler (Valorant, CS2, Apex, Fortnite, …).
- Minecraft'ı **tüm launcher'larda** `javaw.exe` komut satırını inceleyerek tanır (sunucuları `nogui` ile ayıklar).
- Oyun başlayınca: yüksek performans güç planı, bildirimleri sessize alma, işlem önceliği, seçili arka plan uygulamalarını kapatma.
- Oyun kapanınca **her şeyi geri alır**. Uygulama çökerse, bir sonraki açılışta yarım kalan oturum otomatik geri alınır.
- Listeye kendi oyununuzu ekleyebilirsiniz (`.exe` adı ile).

### Sistem optimizasyonu
Geri alınabilir 16 ayar: Oyun Modu, Game DVR kapatma, multimedya zamanlayıcı önceliği, güç planları (Yüksek/Maksimum performans), USB askıya alma, oyunlar için yüksek performanslı GPU ataması, HAGS, fare ivmelenmesi, Nagle algoritması, DNS temizliği, bildirimler, arka plan uygulamaları, görsel efektler, geçici dosya temizliği… Her ayar için risk seviyesi, yönetici gereksinimi ve etki açıklaması gösterilir; "Önerilenleri uygula" tek tıkla tüm güvenli ayarları uygular.

### Minecraft
- **Launcher taraması:** Mojang, Modrinth App, CurseForge, Prism, MultiMC, ATLauncher, GDLauncher, Lunar Client, Badlion, Feather, Technic, HMCL.
- **Grafik ön ayarları:** Maksimum FPS / Dengeli / Yüksek Kalite. Sadece dosyada var olan anahtarlar değiştirilir (sürüm uyumsuzluğu yaratmaz), değerler oyunun aralıklarına göre sınırlanır, tip uyuşmazlıkları atlanır.
- **FPS sınırı:** dokunma / ekran yenileme hızı + %10 / sınırsız / özel (10–260).
- **RAM + JVM:** toplam belleğe ve mod sayısına göre öneri; G1GC bayrakları; launcher'ın kendi bellek alanları kullanılır.
- **Performans modları:** Sodium, Lithium, FerriteCore, Entity Culling, ImmediatelyFast, Embeddium, Rubidium, Phosphor… Modrinth API v2 üzerinden HTTPS ile indirilir, **SHA-512** ile doğrulanır, 64 MB sınırı vardır, aynı modun eski sürümü devre dışı klasörüne taşınır. OptiFine çakışmaları engellenir.
- Oyun veya launcher açıkken değişiklik reddedilir; yedeklerden geri dönülebilir.

### Valorant
- `%LocalAppData%\VALORANT\Saved\Config\<RID>\Windows\GameUserSettings.ini` içindeki `[ScalabilityGroups]` ve vsync ayarlarını düzenler.
- Sadece oyunun kendi yazdığı değerler değiştirilir; bellek, Riot Client ve Vanguard'a dokunulmaz.
- Öncesinde yedek alınır, oyun açıkken düzenleme reddedilir.

### Diğer
- Sistem bilgisi (CPU/GPU/RAM/disk/ekran/güç planı), Java tespiti, geri yükleme noktası, temp temizliği (yalnızca 24 saatten eski dosyalar), DNS flush.
- Türkçe arayüz, koyu tema, işlem günlüğü, sistem tepsisi, yönetici olarak yeniden başlatma.

## Kurulum ve çalıştırma

```powershell
npm install
npm start                # Windows'ta gerçek mod
npm run dev:sim          # simülasyon modu (FPSOPT_DEMO=1)
npm test                 # 141 birim/entegrasyon/arayüz testi
npm run build:win        # NSIS kurulum dosyası (dist/)
```

Tarayıcıda arayüz önizlemesi (Electron gerekmez, simülasyon verisiyle):

```powershell
npm run preview          # http://localhost:4173
```

Yönetici hakları olmadan da çalışır; sistem geneli ayarlar (Game DVR politikası, güç planı, ağ) için arayüzdeki **"Yönetici olarak yeniden başlat"** düğmesini kullanın.

### Simülasyon modu

`FPSOPT_DEMO=1` (veya Windows dışı bir işletim sistemi) uygulamayı **hiçbir gerçek ayara dokunmadan** çalıştırır: sahte bir Windows bilgisayarı (kayıt defteri, güç planları, süreçler, 5 Minecraft profili, Valorant kurulumu) kullanıcı verisi klasöründe oluşturulur. Arayüzü denemek ve testleri çalıştırmak için idealdir.

## Mimari

```
src/main/
  main.js                 Electron ana süreç: IPC, tepsi, tek örnek kilidi
  settings.js  journal.js logger.js backup.js
  platform/
    win.js                Windows: reg.exe, powercfg, tasklist/CIM, PowerShell
    sim.js                Simülasyon: aynı sözleşme, sanal bilgisayar
    index.js              Platform seçimi
  optimizer/
    tweaks.js             16 ayarın tanımı (veri)
    engine.js             Uygula/geri al + durum tespiti
    detector.js           Oyun algılama (yoklama + doğrulama)
    session.js            Otomatik oturum ve çökme kurtarma
    background.js         Arka plan uygulamaları ve korumalı süreçler
    processUtil.js        Java/Minecraft komut satırı ayrımı
    catalog.js            Oyun listesi + özel oyunlar
  games/
    minecraft/{index,launchers,options,jvm,mods}.js
    valorant.js
src/preload/preload.js    contextBridge (beyaz liste kanallar)
src/renderer/             index.html + css + js (bağımlılıksız)
scripts/preview-server.js Tarayıcı önizleme sunucusu (simülasyon verisiyle)
tests/                    node --test (141 test): birim, entegrasyon, IPC sözleşmesi,
                          launcher formatları, ana süreç ve jsdom arayüz testleri
```

Güvenlik: `contextIsolation` açık, `nodeIntegration` kapalı, CSP tanımlı, preload yalnızca izin verilen kanalları geçirir, main süreç her isteği doğrular ve hataları kullanıcıya gösterilebilir mesaja çevirir.

## Sınırlar

- Windows 10/11 x64 hedeflenir; Windows dışı sistemlerde otomatik olarak simülasyon moduna düşer.
- Modrinth 0.8+ örnekleri SQLite `app.db` içinde tutar; bu sürümde yalnızca eski `profile.json` okunur (options.txt ayarları yine de düzenlenebilir).
- Lunar Client ayarları uygulama içinden yönetilir; araç yalnızca Lunar'ın paylaştığı `options.txt` dosyasını düzenler.
- Riot Client, Valorant ayar dosyasını bulutla eşitleyip geri yazabilir; bu durumda aynı ayarları oyun içinden seçmek gerekir.
- Anti-cheat (Vanguard) nedeniyle oyun içi gelişmiş ayarlara müdahale **bilinçli olarak** yapılmaz.

## Lisans

MIT
