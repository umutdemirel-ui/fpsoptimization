# Güvenlik Politikası / Security Policy

## Desteklenen sürümler

| Sürüm | Destek |
| --- | --- |
| 0.1.x | ✅ |
| 0.1.x altı | ❌ |

## Ne yapar, ne yapmaz

FPS Optimizer'ın yetki sınırı kasıtlı olarak dardır. Bir güvenlik açığı bildirirken
bunu göz önünde bulundurun:

**Yaptığı işler**

- Kayıt defteri (`HKCU`, yönetici ise `HKLM`) değerlerini okur/yazar ve önceki
  değerleri `userData/tweaks-state.json` jurnalinde saklar.
- `powercfg` ile güç planı ve USB askıya alma ayarlarını değiştirir.
- Oyunların **kendi ayar dosyalarını** (Minecraft `options.txt`, launcher
  profilleri, Valorant `GameUserSettings.ini`) düzenler; her dosyanın önceki
  hâlini `userData/backups` altına yedekler.
- Modrinth API'sinden **yalnızca kullanıcı isterse** performans modu indirir,
  SHA-512 doğrulaması yapar.
- Seçilen arka plan uygulamalarını sonlandırır (sistem süreçleri ve anti-cheat
  süreçleri koruma listesindedir).

**Yapmadığı işler**

- Oyun süreçlerinin belleğine erişmez, kod enjekte etmez.
- Riot Client, Vanguard veya herhangi bir anti-cheat yazılımıyla etkileşmez.
- Hiçbir veriyi kendi sunucularına göndermez; telemetri yoktur. Tek dış istek
  Modrinth API'sidir ve yalnızca mod kurulumu sırasında yapılır.

## Bildirim

Güvenlik açıklarını **herkese açık issue olarak açmayın**. GitHub'ın özel
bildirim kanalını kullanın:

1. Deponun **Security** sekmesi → **Report a vulnerability**
   (<https://github.com/umutdemirel-ui/fpsoptimization/security/advisories/new>).
2. Mümkünse etkilenen sürümü, yeniden üretme adımlarını ve beklenen/gerçek
   davranışı ekleyin.

Bildirimi en kısa sürede inceleyip yanıtlamaya çalışıyorum. Düzeltme
yayınlandıktan sonra, isterseniz adınızı sürüm notlarında anarım.

## Bilinen sınırlar

- **Kurulum dosyası imzasız.** Windows SmartScreen uyarı gösterebilir. Sürüm
  dosyalarını yalnızca bu deponun **Releases** sayfasından indirin ve SHA-256
  özetini sürüm notlarıyla karşılaştırın. Başka bir yerden gelen kurulum
  dosyasını çalıştırmayın.
- **Yönetici olarak çalıştırma isteğe bağlıdır.** Uygulama yönetici olmadan da
  çalışır; yönetici hakları yalnızca `HKLM`, güç planı ve ağ ayarları için
  gerekir. Gerekmedikçe yükseltmeyin.
- **Tarayıcı önizlemesi (`npm run preview`) bir geliştirme aracıdır.** Varsayılan
  olarak yalnızca `127.0.0.1` üzerinde dinler ve API'yi rastgele bir token ile
  korur. `PREVIEW_HOST=0.0.0.0` ile ağa açarsanız yalnızca güvendiğiniz bir
  makinede ve kısa süreliğine kullanın.

## İngilizce özet

This app only edits registry values, power settings and the games' own config
files, and stores a journal/backup of every change so it can be reverted. It
never reads game process memory and never touches anti-cheat software. Please
report vulnerabilities privately through GitHub Security Advisories, not in
public issues. Release installers are unsigned (SmartScreen warning), so
download them only from this repository's Releases page.
