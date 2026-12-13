import { defaultConfig } from '../sim/params.js';
import { defaultFcConfig, bfDefaultFcConfig, STOCK_DUMP } from '../sim/fc.js';
import { parseDump, applyDump } from '../sim/bfdump.js';
import { PAVO_PICO_II_O4_STOCK } from '../sim/presets.js';

const KEY = 'pavo-sim-settings-v2';

export function defaultSettings() {
  return {
    config: defaultConfig(),
    fc: defaultFcConfig(),
    dumpText: PAVO_PICO_II_O4_STOCK,
    pidProfile: STOCK_DUMP.activeProfile,
    rateProfile: STOCK_DUMP.activeRate,
    cam: { lens: 'fisheye', fovDeg: null, tiltDeg: null, latencyMs: 22, quality: 768, cellAvg: true },
  };
}

function merge(base, over) {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return over ?? base;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const k of Object.keys(over)) {
    out[k] = base && typeof base[k] === 'object' && !Array.isArray(base[k]) ? merge(base[k], over[k]) : over[k];
  }
  return out;
}

export function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s) return merge(defaultSettings(), s);
  } catch { /* ignore */ }
  return defaultSettings();
}

export function saveSettings(s) { localStorage.setItem(KEY, JSON.stringify(s)); }

// Reconstrói a configuração da controladora a partir do dump salvo e dos perfis escolhidos.
export function rebuildFc(s) {
  const dump = parseDump(s.dumpText || PAVO_PICO_II_O4_STOCK);
  s.fc = applyDump(bfDefaultFcConfig(), dump, s.pidProfile ?? dump.activeProfile, s.rateProfile ?? dump.activeRate);
  return dump;
}
