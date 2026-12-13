import { defaultConfig } from '../sim/params.js';
import { defaultFcConfig } from '../sim/fc.js';

const KEY = 'pavo-sim-settings-v1';

export function defaultSettings() {
  return {
    config: defaultConfig(),
    fc: defaultFcConfig(),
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
