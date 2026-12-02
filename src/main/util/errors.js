'use strict';

/** Error carrying a message that is safe to show directly in the UI. */
class AppError extends Error {
  constructor(message, code = 'APP_ERROR') {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.userFacing = true;
  }
}

function toUserMessage(err) {
  if (!err) return 'Bilinmeyen hata.';
  if (err.userFacing) return err.message;
  if (err.code === 'ENOENT') return 'Dosya veya klasör bulunamadı.';
  if (err.code === 'EACCES' || err.code === 'EPERM') return 'Erişim reddedildi. Uygulamayı yönetici olarak çalıştırın.';
  if (err.code === 'EBUSY') return 'Dosya başka bir program tarafından kullanılıyor.';
  return err.message || String(err);
}

module.exports = { AppError, toUserMessage };
