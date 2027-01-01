'use strict';

const { TWEAKS, CATEGORIES, getTweak, publicMeta } = require('./tweaks');
const { AppError } = require('../util/errors');
const { formatBytes } = require('../util/text');

const THROTTLING = {
  hive: 'HKLM',
  key: 'SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile',
  name: 'NetworkThrottlingIndex',
  type: 'REG_DWORD',
};
const THROTTLING_OFF = 4294967295;
const TCPIP_INTERFACES = 'SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces';
const GPU_PREF_KEY = 'Software\\Microsoft\\DirectX\\UserGpuPreferences';

function parseRegNumber(value) {
  if (typeof value === 'number') return value;
  const s = String(value == null ? '' : value).trim();
  if (/^0x[0-9a-f]+$/i.test(s)) return Number(BigInt(s));
  if (/^-?\d+$/.test(s)) return Number(s);
  return NaN;
}

function regEquals(type, current, desired) {
  if (type === 'REG_DWORD' || type === 'REG_QWORD') {
    const a = parseRegNumber(current);
    const b = parseRegNumber(desired);
    return Number.isFinite(a) && Number.isFinite(b) && a === b;
  }
  return String(current) === String(desired);
}

function displayRegValue(type, value) {
  if (type === 'REG_DWORD' || type === 'REG_QWORD') {
    const n = parseRegNumber(value);
    if (Number.isFinite(n)) return String(n);
  }
  return String(value);
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

class TweakEngine {
  constructor({ platform, journal, logger, getGpuTargets, onChange } = {}) {
    this.platform = platform;
    this.journal = journal;
    this.logger = logger;
    this.getGpuTargets = getGpuTargets || (async () => []);
    this.onChange = onChange || null;
  }

  list() {
    return TWEAKS.map(publicMeta);
  }

  categories() {
    return CATEGORIES;
  }

  async status(id) {
    const tweak = getTweak(id);
    if (!tweak) throw new AppError('Bilinmeyen ayar.');
    try {
      const state = await this[`status_${tweak.kind}`](tweak);
      return { ...publicMeta(tweak), available: true, ...state };
    } catch (err) {
      return { ...publicMeta(tweak), applied: false, available: false, detail: err.message, error: true };
    }
  }

  async statusAll() {
    return mapLimit(TWEAKS, 4, (tweak) => this.status(tweak.id));
  }

  /**
   * Score for an already computed status list. Callers that need both the list
   * and the score must use this instead of `score()`, which sweeps every tweak
   * again (one process spawn per registry value on Windows).
   */
  scoreFrom(statuses) {
    const recommended = statuses.filter((s) => s.recommended && s.kind !== 'action' && s.available);
    const applied = recommended.filter((s) => s.applied).length;
    return {
      total: recommended.length,
      applied,
      percent: recommended.length ? Math.round((applied / recommended.length) * 100) : 0,
    };
  }

  async score() {
    return this.scoreFrom(await this.statusAll());
  }

  async apply(id) {
    const tweak = getTweak(id);
    if (!tweak) throw new AppError('Bilinmeyen ayar.');
    if (tweak.admin && !(await this.platform.isAdmin())) {
      throw new AppError('Bu ayar yönetici hakları gerektirir. Uygulamayı yönetici olarak yeniden başlatın.');
    }
    const result = await this[`apply_${tweak.kind}`](tweak);
    if (this.logger) this.logger.success(`${tweak.title}: ${result.message}`);
    if (this.onChange) this.onChange(id);
    return { ok: true, id, ...result };
  }

  async revert(id) {
    const tweak = getTweak(id);
    if (!tweak) throw new AppError('Bilinmeyen ayar.');
    if (tweak.admin && !(await this.platform.isAdmin())) {
      throw new AppError('Bu ayarı geri almak için yönetici hakları gerekir.');
    }
    const result = await this[`revert_${tweak.kind}`](tweak);
    if (this.logger) this.logger.info(`${tweak.title}: ${result.message}`);
    if (this.onChange) this.onChange(id);
    return { ok: true, id, ...result };
  }

  async applyMany(ids) {
    const results = [];
    for (const id of ids) {
      try {
        results.push(await this.apply(id));
      } catch (err) {
        results.push({ ok: false, id, message: err.message });
      }
    }
    return results;
  }

  async applyRecommended() {
    return this.applyMany(TWEAKS.filter((t) => t.recommended).map((t) => t.id));
  }

  async revertAll() {
    const ids = await this.journal.ids();
    const results = [];
    for (const id of ids) {
      try {
        results.push(await this.revert(id));
      } catch (err) {
        results.push({ ok: false, id, message: err.message });
      }
    }
    return results;
  }

  // ---------------------------------------------------------------- registry

  async status_reg(tweak) {
    const reads = await mapLimit(tweak.values, 6, (v) => this.platform.reg.read(v.hive, v.key, v.name));
    const applied = reads.every((r, i) => r.exists && regEquals(tweak.values[i].type, r.value, tweak.values[i].value));
    const detail = tweak.values
      .map((v, i) => `${v.name} = ${reads[i].exists ? displayRegValue(reads[i].type, reads[i].value) : 'yok'}`)
      .join(' · ');
    return { applied, detail };
  }

  async apply_reg(tweak) {
    const reads = await mapLimit(tweak.values, 6, (v) => this.platform.reg.read(v.hive, v.key, v.name));
    const applied = reads.every((r, i) => r.exists && regEquals(tweak.values[i].type, r.value, tweak.values[i].value));
    if (applied) {
      // Keep an existing snapshot: it is still needed to undo the change.
      return { alreadyApplied: true, message: 'zaten uygulanmış.' };
    }
    if (!(await this.journal.has(tweak.id))) {
      await this.journal.set(tweak.id, {
        values: tweak.values.map((v, i) => ({
          hive: v.hive,
          key: v.key,
          name: v.name,
          existed: reads[i].exists,
          type: reads[i].type || v.type,
          value: reads[i].value,
        })),
      });
    }
    for (const v of tweak.values) {
      await this.platform.reg.write(v.hive, v.key, v.name, v.type, v.value);
    }
    return { message: 'uygulandı.' };
  }

  async revert_reg(tweak) {
    const entry = await this.journal.get(tweak.id);
    if (!entry || !entry.data || !Array.isArray(entry.data.values)) {
      return { message: 'geri alınacak kayıt yok.' };
    }
    for (const v of entry.data.values) {
      if (v.existed) {
        await this.platform.reg.write(v.hive, v.key, v.name, v.type, v.value);
      } else {
        await this.platform.reg.remove(v.hive, v.key, v.name);
      }
    }
    await this.journal.remove(tweak.id);
    return { message: 'eski değerlerine döndürüldü.' };
  }

  // ------------------------------------------------------------------- power

  async status_power(tweak) {
    const active = await this.platform.power.getActivePlan();
    const plans = await this.platform.power.listPlans();
    const entry = await this.journal.get(tweak.id);
    const targets = [tweak.plan];
    if (entry && entry.data && entry.data.createdPlan) targets.push(entry.data.createdPlan);
    const exists = plans.some((p) => targets.includes(p.guid));
    return {
      applied: targets.includes(active.guid),
      available: exists || Boolean(tweak.create),
      detail: `Etkin plan: ${active.name || active.guid}`,
    };
  }

  async apply_power(tweak) {
    const active = await this.platform.power.getActivePlan();
    const plans = await this.platform.power.listPlans();
    let target = plans.some((p) => p.guid === tweak.plan) ? tweak.plan : null;
    let createdPlan = null;
    if (!target) {
      if (!tweak.create) throw new AppError('Bu güç planı bu sistemde bulunamadı.');
      createdPlan = await this.platform.power.duplicatePlan(tweak.plan);
      target = createdPlan;
    }
    if (active.guid === target) {
      return { alreadyApplied: true, message: 'zaten etkin.' };
    }
    // Keep the plan the user originally had. Applying the tweak twice must not
    // replace that snapshot with an intermediate plan, otherwise reverting
    // would no longer return the machine to its real original state.
    const existing = await this.journal.get(tweak.id);
    if (!existing) {
      await this.journal.set(tweak.id, { previousPlan: active.guid, createdPlan });
    } else if (createdPlan && !(existing.data && existing.data.createdPlan)) {
      await this.journal.set(tweak.id, { ...(existing.data || {}), createdPlan });
    }
    await this.platform.power.setActivePlan(target);
    return { message: `güç planı "${active.name || active.guid}" yerine yüksek performans planı etkinleştirildi.` };
  }

  async revert_power(tweak) {
    const entry = await this.journal.get(tweak.id);
    if (!entry || !entry.data || !entry.data.previousPlan) {
      return { message: 'geri alınacak kayıt yok.' };
    }
    await this.platform.power.setActivePlan(entry.data.previousPlan);
    if (entry.data.createdPlan) {
      await this.platform.power.deletePlan(entry.data.createdPlan).catch(() => {});
    }
    await this.journal.remove(tweak.id);
    return { message: 'önceki güç planına dönüldü.' };
  }

  // --------------------------------------------------------------------- usb

  async status_usb() {
    const active = await this.platform.power.getActivePlan();
    const current = await this.platform.power.getUsbSuspend(active.guid);
    const label = (v) => (v === 0 ? 'kapalı' : 'açık');
    return {
      applied: current.ac === 0 && current.dc === 0,
      detail: `Fişte: ${label(current.ac)} · Pilde: ${label(current.dc)}`,
    };
  }

  async apply_usb(tweak) {
    const active = await this.platform.power.getActivePlan();
    const current = await this.platform.power.getUsbSuspend(active.guid);
    if (current.ac === 0 && current.dc === 0) {
      return { alreadyApplied: true, message: 'zaten kapalı.' };
    }
    await this.journal.set(tweak.id, { scheme: active.guid, ac: current.ac, dc: current.dc });
    await this.platform.power.setUsbSuspend(active.guid, 0, 0);
    return { message: 'USB seçici askıya alma kapatıldı.' };
  }

  async revert_usb(tweak) {
    const entry = await this.journal.get(tweak.id);
    if (!entry || !entry.data) return { message: 'geri alınacak kayıt yok.' };
    await this.platform.power.setUsbSuspend(entry.data.scheme, entry.data.ac, entry.data.dc);
    await this.journal.remove(tweak.id);
    return { message: 'USB ayarı eski haline döndürüldü.' };
  }

  // ------------------------------------------------------------------- nagle

  async activeInterfaces() {
    const subkeys = await this.platform.reg.listSubkeys('HKLM', TCPIP_INTERFACES);
    const active = [];
    for (const sub of subkeys) {
      const key = `${TCPIP_INTERFACES}\\${sub}`;
      const dhcp = await this.platform.reg.read('HKLM', key, 'DhcpIPAddress');
      const staticIp = await this.platform.reg.read('HKLM', key, 'IPAddress');
      const hasDhcp = dhcp.exists && dhcp.value && dhcp.value !== '0.0.0.0';
      const hasStatic = staticIp.exists && staticIp.value && staticIp.value !== '0.0.0.0';
      if (hasDhcp || hasStatic) active.push(sub);
    }
    return active;
  }

  async status_nagle() {
    const throttling = await this.platform.reg.read(THROTTLING.hive, THROTTLING.key, THROTTLING.name);
    const interfaces = await this.activeInterfaces();
    let configured = 0;
    for (const iface of interfaces) {
      const ack = await this.platform.reg.read('HKLM', `${TCPIP_INTERFACES}\\${iface}`, 'TcpAckFrequency');
      if (ack.exists && parseRegNumber(ack.value) === 1) configured++;
    }
    const throttlingOff = throttling.exists && parseRegNumber(throttling.value) === THROTTLING_OFF;
    return {
      applied: throttlingOff && interfaces.length > 0 && configured === interfaces.length,
      available: interfaces.length > 0,
      detail: `${configured}/${interfaces.length} ağ arabirimi · ağ kısıtlaması ${throttlingOff ? 'kapalı' : 'açık'}`,
    };
  }

  async apply_nagle(tweak) {
    const interfaces = await this.activeInterfaces();
    if (!interfaces.length) throw new AppError('Etkin bir ağ arabirimi bulunamadı.');
    const snapshot = [];
    for (const iface of interfaces) {
      for (const name of ['TcpAckFrequency', 'TCPNoDelay']) {
        const current = await this.platform.reg.read('HKLM', `${TCPIP_INTERFACES}\\${iface}`, name);
        snapshot.push({
          hive: 'HKLM',
          key: `${TCPIP_INTERFACES}\\${iface}`,
          name,
          existed: current.exists,
          type: current.type || 'REG_DWORD',
          value: current.value,
        });
      }
    }
    const throttling = await this.platform.reg.read(THROTTLING.hive, THROTTLING.key, THROTTLING.name);
    snapshot.push({
      hive: THROTTLING.hive,
      key: THROTTLING.key,
      name: THROTTLING.name,
      existed: throttling.exists,
      type: throttling.type || 'REG_DWORD',
      value: throttling.value,
    });

    if (!(await this.journal.has(tweak.id))) {
      await this.journal.set(tweak.id, { values: snapshot });
    }
    for (const v of snapshot) {
      const next = v.name === THROTTLING.name ? '0xffffffff' : 1;
      await this.platform.reg.write(v.hive, v.key, v.name, 'REG_DWORD', next);
    }
    return { message: `${interfaces.length} ağ arabirimi için uygulandı.` };
  }

  async revert_nagle(tweak) {
    return this.revert_reg(tweak);
  }

  // ----------------------------------------------------------------- gpuPref

  async status_gpuPref() {
    const targets = await this.getGpuTargets();
    if (!targets.length) {
      return { applied: false, available: false, detail: 'Hedef uygulama bulunamadı (Valorant veya Java).' };
    }
    let configured = 0;
    for (const target of targets) {
      const current = await this.platform.reg.read('HKCU', GPU_PREF_KEY, target.path);
      if (current.exists && /GpuPreference\s*=\s*2/.test(current.value)) configured++;
    }
    return {
      applied: configured === targets.length,
      detail: `${configured}/${targets.length} uygulama yüksek performanslı GPU'ya atandı`,
    };
  }

  async apply_gpuPref(tweak) {
    const targets = await this.getGpuTargets();
    if (!targets.length) throw new AppError('Hedef uygulama bulunamadı (Valorant veya Java).');
    const snapshot = [];
    for (const target of targets) {
      const current = await this.platform.reg.read('HKCU', GPU_PREF_KEY, target.path);
      snapshot.push({
        hive: 'HKCU',
        key: GPU_PREF_KEY,
        name: target.path,
        existed: current.exists,
        type: current.type || 'REG_SZ',
        value: current.value,
      });
    }
    if (!(await this.journal.has(tweak.id))) {
      await this.journal.set(tweak.id, { values: snapshot });
    }
    for (const target of targets) {
      await this.platform.reg.write('HKCU', GPU_PREF_KEY, target.path, 'REG_SZ', 'GpuPreference=2;');
    }
    return { message: `${targets.length} uygulama için GPU tercihi ayarlandı.` };
  }

  async revert_gpuPref(tweak) {
    return this.revert_reg(tweak);
  }

  // ------------------------------------------------------------------ action

  async status_action() {
    return { applied: false, detail: 'Tek seferlik işlem' };
  }

  async apply_action(tweak) {
    if (tweak.action === 'flushDns') {
      await this.platform.flushDns();
      return { message: 'DNS önbelleği temizlendi.' };
    }
    if (tweak.action === 'cleanTemp') {
      const result = await this.platform.cleanTemp();
      const kept = Number(result.skipped) > 0 ? `, ${result.skipped} öğe korundu` : '';
      return { message: `${result.removed} öğe silindi, ${formatBytes(result.freedBytes)} boşaltıldı${kept}.` };
    }
    throw new AppError('Bilinmeyen işlem.');
  }

  async revert_action() {
    return { message: 'bu işlem geri alınamaz.' };
  }
}

module.exports = { TweakEngine, parseRegNumber, regEquals, displayRegValue, mapLimit, GPU_PREF_KEY, TCPIP_INTERFACES, THROTTLING };
