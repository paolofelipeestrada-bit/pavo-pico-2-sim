// Leitor de "dump" / "diff" da CLI do Betaflight.
// Extrai PIDs, filtros, rates, limites de throttle, idle, modos AUX etc. e
// converte para a configuração da controladora simulada (fc.js).

export const BF_MODES = { 0: 'ARM', 1: 'ANGLE', 2: 'HORIZON', 13: 'BEEPER', 35: 'FLIPOVER' };

export function parseDump(text) {
  const master = {};
  const profiles = {};
  const rateprofiles = {};
  const features = {};
  const aux = [];
  let section = 'master';
  let cur = 0;
  let activeProfile = 0;
  let activeRate = 0;
  let version = '';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^#\s*Betaflight/.test(line)) { version = line.replace(/^#\s*/, ''); continue; }
    if (line.startsWith('#')) continue;
    let m;
    if ((m = /^profile (\d+)$/.exec(line))) {
      section = 'profile'; cur = +m[1]; profiles[cur] ??= {}; activeProfile = cur; continue;
    }
    if ((m = /^rateprofile (\d+)$/.exec(line))) {
      section = 'rate'; cur = +m[1]; rateprofiles[cur] ??= {}; activeRate = cur; continue;
    }
    if ((m = /^set (\S+)\s*=\s*(.*)$/.exec(line))) {
      const target = section === 'profile' ? profiles[cur] : section === 'rate' ? rateprofiles[cur] : master;
      target[m[1]] = m[2].trim();
      continue;
    }
    if ((m = /^feature (-?)(\S+)$/.exec(line))) { features[m[2]] = m[1] !== '-'; continue; }
    if ((m = /^aux (\d+) (\d+) (\d+) (\d+) (\d+)/.exec(line))) {
      const [, , mode, ch, lo, hi] = m.map(Number);
      if (hi > lo) aux.push({ mode, name: BF_MODES[mode] ?? `MODO ${mode}`, channel: ch, min: lo, max: hi });
    }
  }
  if (!Object.keys(profiles).length) profiles[0] = {};
  if (!Object.keys(rateprofiles).length) rateprofiles[0] = {};
  return { version, master, profiles, rateprofiles, features, aux, activeProfile, activeRate };
}

const num = (o, k) => (o && o[k] !== undefined && o[k] !== '' && !isNaN(parseFloat(o[k])) ? parseFloat(o[k]) : undefined);
const set = (obj, key, v) => { if (v !== undefined && !Number.isNaN(v)) obj[key] = v; };

export function profileName(dump, i) {
  const n = dump.profiles[i]?.profile_name;
  return n && n !== '-' ? n : `Perfil ${i + 1}`;
}

export function rateProfileName(dump, i) {
  const r = dump.rateprofiles[i] || {};
  const n = r.rateprofile_name && r.rateprofile_name !== '-' ? r.rateprofile_name : `Rates ${i + 1}`;
  const lim = r.throttle_limit_type && r.throttle_limit_type !== 'OFF' ? ` (throttle ${r.throttle_limit_type} ${r.throttle_limit_percent}%)` : '';
  return n + lim;
}

// Aplica as configurações "globais" (master) e os modos AUX.
export function applyMaster(cfg, dump) {
  const M = dump.master;
  const lpf1 = num(M, 'gyro_lpf1_static_hz');
  const dynMin = num(M, 'gyro_lpf1_dyn_min_hz');
  if (lpf1 !== undefined) cfg.gyroLpfHz = dynMin ? dynMin : lpf1; // 0 = desligado
  set(cfg, 'gyroLpf2Hz', num(M, 'gyro_lpf2_static_hz'));
  const idle = num(M, 'dshot_idle_value');
  if (idle !== undefined) cfg.motorIdle = idle / 10000;
  set(cfg, 'smallAngleDeg', num(M, 'small_angle'));
  const ast = num(M, 'airmode_start_throttle_percent');
  if (ast !== undefined) cfg.airmodeStartThrottle = ast / 100;
  const w = num(M, 'vbat_warning_cell_voltage');
  if (w !== undefined) cfg.vbatWarning = w / 100;
  const c = num(M, 'vbat_min_cell_voltage');
  if (c !== undefined) cfg.vbatCritical = c / 100;
  if (M.yaw_motors_reversed) cfg.yawMotorsReversed = M.yaw_motors_reversed === 'ON';
  set(cfg, 'crashflipExpo', num(M, 'crashflip_expo'));
  set(cfg, 'crashflipMotorPercent', num(M, 'crashflip_motor_percent'));
  if (dump.features.AIRMODE !== undefined) cfg.airmode = dump.features.AIRMODE;
  if (dump.features.ANTI_GRAVITY !== undefined) cfg.antiGravity = dump.features.ANTI_GRAVITY;
  if (dump.aux.length) cfg.aux = dump.aux.map((a) => ({ ...a }));
  cfg.craftName = M.craft_name || cfg.craftName;
  cfg.firmware = dump.version || cfg.firmware;
  return cfg;
}

export function applyPidProfile(cfg, dump, i) {
  const P = dump.profiles[i] || {};
  for (const ax of ['roll', 'pitch', 'yaw']) {
    const cur = cfg.pid[ax];
    const v = [num(P, `p_${ax}`), num(P, `i_${ax}`), num(P, `d_${ax}`), num(P, `f_${ax}`), num(P, `d_min_${ax}`)];
    cfg.pid[ax] = cur.map((x, k) => (v[k] !== undefined ? v[k] : x));
  }
  const dmin = num(P, 'dterm_lpf1_dyn_min_hz');
  const dmax = num(P, 'dterm_lpf1_dyn_max_hz');
  if (dmin) { cfg.dtermLpfHz = dmin; cfg.dtermLpfDynMaxHz = dmax ?? dmin; set(cfg, 'dtermLpfDynExpo', num(P, 'dterm_lpf1_dyn_expo')); }
  else if (num(P, 'dterm_lpf1_static_hz') !== undefined) { cfg.dtermLpfHz = num(P, 'dterm_lpf1_static_hz'); cfg.dtermLpfDynMaxHz = 0; }
  set(cfg, 'dtermLpf2Hz', num(P, 'dterm_lpf2_static_hz'));
  const tr = num(P, 'tpa_rate'); if (tr !== undefined) cfg.tpaRate = tr / 100;
  const tb = num(P, 'tpa_breakpoint'); if (tb !== undefined) cfg.tpaBreakpoint = (tb - 1000) / 1000;
  set(cfg, 'itermLimit', num(P, 'iterm_limit'));
  set(cfg, 'pidSumLimit', num(P, 'pidsum_limit'));
  set(cfg, 'pidSumLimitYaw', num(P, 'pidsum_limit_yaw'));
  set(cfg, 'itermRelaxCutoff', num(P, 'iterm_relax_cutoff'));
  set(cfg, 'angleLimitDeg', num(P, 'angle_limit'));
  set(cfg, 'angleStrength', num(P, 'angle_p_gain'));
  set(cfg, 'horizonLevelStrength', num(P, 'horizon_level_strength'));
  set(cfg, 'antiGravityGain', num(P, 'anti_gravity_gain'));
  set(cfg, 'antiGravityPGain', num(P, 'anti_gravity_p_gain'));
  const boost = num(P, 'throttle_boost'); if (boost !== undefined) cfg.throttleBoost = boost / 10;
  set(cfg, 'throttleBoostCutoff', num(P, 'throttle_boost_cutoff'));
  set(cfg, 'yawLowpassHz', num(P, 'yaw_lowpass_hz'));
  const mol = num(P, 'motor_output_limit'); if (mol !== undefined) cfg.motorOutputLimit = mol / 100;
  cfg.pidProfileName = profileName(dump, i);
  cfg.pidProfile = i;
  return cfg;
}

export function applyRateProfile(cfg, dump, i) {
  const R = dump.rateprofiles[i] || {};
  const type = (R.rates_type || 'ACTUAL').toUpperCase();
  if (type === 'ACTUAL') {
    cfg.rates.type = 'actual';
    for (const ax of ['roll', 'pitch', 'yaw']) {
      const r = cfg.rates[ax];
      const c = num(R, `${ax}_rc_rate`); if (c !== undefined) r.center = c * 10;
      const s = num(R, `${ax}_srate`); if (s !== undefined) r.max = s * 10;
      const e = num(R, `${ax}_expo`); if (e !== undefined) r.expo = e / 100;
    }
  } else if (type === 'BETAFLIGHT') {
    cfg.rates.type = 'betaflight';
    for (const ax of ['roll', 'pitch', 'yaw']) {
      const r = cfg.rates.bf[ax];
      const c = num(R, `${ax}_rc_rate`); if (c !== undefined) r.rc = c / 100;
      const s = num(R, `${ax}_srate`); if (s !== undefined) r.sr = s / 100;
      const e = num(R, `${ax}_expo`); if (e !== undefined) r.expo = e / 100;
    }
  }
  const tm = num(R, 'thr_mid'); if (tm !== undefined) cfg.throttleMid = tm / 100;
  const te = num(R, 'thr_expo'); if (te !== undefined) cfg.throttleExpo = te / 100;
  cfg.throttleLimitType = (R.throttle_limit_type || cfg.throttleLimitType || 'OFF').toUpperCase();
  const tl = num(R, 'throttle_limit_percent'); if (tl !== undefined) cfg.throttleLimitPercent = tl;
  cfg.rateProfileName = rateProfileName(dump, i);
  cfg.rateProfile = i;
  return cfg;
}

export function applyDump(cfg, dump, pidProfile = dump.activeProfile, rateProfile = dump.activeRate) {
  applyMaster(cfg, dump);
  applyPidProfile(cfg, dump, pidProfile);
  applyRateProfile(cfg, dump, rateProfile);
  return cfg;
}
