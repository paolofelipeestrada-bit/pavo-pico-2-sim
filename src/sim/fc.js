// Controladora de voo que imita o Betaflight 4.5 (F4 2-3S 20A AIO do Pico II).
// - Rates "Actual" e "Betaflight", limite de throttle (SCALE/CLIP) do rate profile.
// - PID com as mesmas escalas internas do Betaflight (PTERM_SCALE etc.), então
//   os números do Betaflight Configurator têm o mesmo "peso" aqui.
// - Filtros PT1 de giro e D-term (D-term LPF1 dinâmico por throttle), suavização de RC,
//   feedforward, iterm_relax, anti-gravity, throttle boost, TPA no D, D-min/D-max,
//   yaw lowpass, airmode com airmode_start_throttle_percent e mixer QuadX.
// - Modos: ACRO, ANGLE, HORIZON e FLIP OVER AFTER CRASH (turtle).
// - A configuração padrão é o dump de fábrica do Pavo Pico II O4 (presets/).

import { PT1, clamp, qRotateInv, RAD2DEG } from './math.js';
import { parseDump, applyDump } from './bfdump.js';
import { PAVO_PICO_II_O4_STOCK } from './presets.js';

const PTERM_SCALE = 0.032029;
const ITERM_SCALE = 0.244381;
const DTERM_SCALE = 0.000529;
const FF_SCALE = 0.013754;

// Padrões genéricos do Betaflight 4.5 (sem o tune da BetaFPV).
export function bfDefaultFcConfig() {
  return {
    craftName: '',
    firmware: '',
    pidProfile: 0,
    pidProfileName: 'Betaflight 4.5 padrão',
    rateProfile: 0,
    rateProfileName: 'Rates 1',
    pid: {
      // [P, I, D(max), F, Dmin]
      roll: [45, 80, 40, 120, 30],
      pitch: [47, 84, 46, 125, 34],
      yaw: [45, 80, 0, 120, 0],
    },
    rates: {
      type: 'actual', // 'actual' | 'betaflight'
      roll: { center: 70, max: 670, expo: 0 },
      pitch: { center: 70, max: 670, expo: 0 },
      yaw: { center: 70, max: 670, expo: 0 },
      bf: {
        roll: { rc: 1.0, sr: 0.7, expo: 0 },
        pitch: { rc: 1.0, sr: 0.7, expo: 0 },
        yaw: { rc: 1.0, sr: 0.7, expo: 0 },
      },
    },
    throttleMid: 0.5,
    throttleExpo: 0,
    throttleLimitType: 'OFF', // OFF | SCALE | CLIP
    throttleLimitPercent: 100,
    motorIdle: 0.055, // dshot_idle_value 550
    motorOutputLimit: 1.0,
    airmode: true,
    airmodeStartThrottle: 0.25,
    gyroLpfHz: 250, // 0 = desligado
    gyroLpf2Hz: 500,
    dtermLpfHz: 75, // LPF1 (mínimo, se dinâmico)
    dtermLpfDynMaxHz: 150, // 0 = estático
    dtermLpfDynExpo: 5,
    dtermLpf2Hz: 150,
    rcSmoothingHz: 40,
    ffSmoothingHz: 15,
    tpaRate: 0.65,
    tpaBreakpoint: 0.35,
    itermLimit: 400,
    itermRelaxCutoff: 15,
    pidSumLimit: 500,
    pidSumLimitYaw: 400,
    yawLowpassHz: 100,
    antiGravity: true,
    antiGravityGain: 80,
    antiGravityPGain: 100,
    throttleBoost: 0.5,
    throttleBoostCutoff: 15,
    angleLimitDeg: 60,
    angleStrength: 50,
    horizonLevelStrength: 50,
    smallAngleDeg: 25,
    vbatWarning: 3.5,
    vbatCritical: 3.3,
    yawMotorsReversed: false,
    crashflipExpo: 35,
    crashflipMotorPercent: 0,
    gyroNoiseDps: 0.6,
    // Modos por canal AUX (como "aux" do Betaflight). channel: 0 = AUX1.
    aux: [
      { mode: 0, name: 'ARM', channel: 0, min: 1700, max: 2100 },
    ],
  };
}

// Configuração de fábrica do Pavo Pico II O4 (dump da BetaFPV, perfil "DJI O4").
export const STOCK_DUMP = parseDump(PAVO_PICO_II_O4_STOCK);
export function defaultFcConfig() {
  return applyDump(bfDefaultFcConfig(), STOCK_DUMP);
}

function actualRate(x, r) {
  const ax = Math.abs(x);
  const expof = ax * (Math.pow(x, 5) * r.expo + x * (1 - r.expo));
  const stickMovement = Math.max(0, r.max - r.center);
  return x * r.center + stickMovement * expof;
}

function bfRate(x, r) {
  const ax = Math.abs(x);
  let rc = x;
  if (r.expo) rc = x * ax * ax * ax * r.expo + x * (1 - r.expo);
  let rcRate = r.rc;
  if (rcRate > 2) rcRate += 14.54 * (rcRate - 2);
  let angleRate = 200 * rcRate * rc;
  if (r.sr) angleRate *= 1 / clamp(1 - ax * r.sr, 0.01, 1);
  return clamp(angleRate, -1998, 1998);
}

export function stickToRate(cfg, axis, x) {
  if (cfg.rates.type === 'betaflight') return bfRate(x, cfg.rates.bf[axis]);
  return actualRate(x, cfg.rates[axis]);
}

// Throttle do stick (0..1) → throttle do mixer, com mid/expo e limite do rate profile.
export function stickToThrottle(cfg, thr) {
  const tm = cfg.throttleMid, te = cfg.throttleExpo;
  if (te > 0) {
    const t = thr - tm;
    const y = t < 0 ? tm : 1 - tm;
    thr = tm + t * (1 - te + te * (t * t) / (y * y));
  }
  const lim = (cfg.throttleLimitPercent ?? 100) / 100;
  if (cfg.throttleLimitType === 'SCALE') thr *= lim;
  else if (cfg.throttleLimitType === 'CLIP') thr = Math.min(thr, lim);
  return clamp(thr, 0, 1);
}

// Converte o valor de um canal AUX (µs 1000–2000) nos modos ativos, como o Betaflight.
export function activeModes(cfg, auxUs) {
  const out = new Set();
  if (!auxUs) return out;
  for (const a of cfg.aux || []) {
    const v = auxUs[a.channel];
    if (v === undefined || v === null) continue;
    if (v >= a.min && v < a.max + 1) out.add(a.name);
  }
  return out;
}

// Filtro PT1 que vira "passa direto" com frequência 0 (desligado no BF)
class OptPT1 {
  constructor(hz, dt) { this.dt = dt; this.set(hz); }
  set(hz) { this.hz = hz; this.f = hz > 0 ? new PT1(hz, this.dt) : null; }
  apply(x) { return this.f ? this.f.apply(x) : x; }
}

export class FlightController {
  constructor(cfg, dt, rng) {
    this.cfg = cfg;
    this.dt = dt;
    this.rng = rng;
    this.mixer = null;
    this.reset();
  }

  setupMixer(motorPos, spins) {
    // coeficientes por motor: [roll, pitch, yaw] (roll direita +, nariz para cima +, yaw direita +)
    this.mixer = motorPos.map((p, i) => [-Math.sign(p[0]), -Math.sign(p[2]), spins[i]]);
    // tabela no formato do Betaflight (pitch + = nariz para baixo), usada no turtle mode
    this.bfMixer = this.mixer.map(([r, p, y]) => [r, -p, y]);
  }

  reset() {
    const dt = this.dt;
    const c = this.cfg;
    this.armed = false;
    this.turtle = false;
    this.airmodeActive = false;
    this.mode = 'acro';
    this.gyroF1 = [0, 1, 2].map(() => new OptPT1(c.gyroLpfHz, dt));
    this.gyroF2 = [0, 1, 2].map(() => new OptPT1(c.gyroLpf2Hz, dt));
    this.dF1 = [0, 1, 2].map(() => new PT1(c.dtermLpfHz || 1000, dt));
    this.dF2 = [0, 1, 2].map(() => new OptPT1(c.dtermLpf2Hz, dt));
    this.rcF = [0, 1, 2, 3].map(() => [new PT1(c.rcSmoothingHz, dt), new PT1(c.rcSmoothingHz, dt), new PT1(c.rcSmoothingHz, dt)]);
    this.ffF = [0, 1, 2].map(() => new PT1(c.ffSmoothingHz, dt));
    this.relaxF = [0, 1, 2].map(() => new PT1(c.itermRelaxCutoff || 15, dt));
    this.dBoostF = [0, 1, 2].map(() => new PT1(10, dt));
    this.yawPF = new OptPT1(c.yawLowpassHz, dt);
    this.agF = new PT1(5, dt);
    this.agMagF = new PT1(10, dt);
    this.boostF = new PT1(c.throttleBoostCutoff || 15, dt);
    this.iterm = [0, 0, 0];
    this.prevGyroD = [0, 0, 0];
    this.prevSp = [0, 0, 0];
    this.setpoint = [0, 0, 0];
    this.gyro = [0, 0, 0];
    this.pidOut = [0, 0, 0];
    this.motorMix = [0, 0, 0, 0];
    this.duties = [0, 0, 0, 0];
    this.throttle = 0;
    this.stickThrottle = 0;
    this.dtermCutoff = c.dtermLpfHz;
  }

  smooth3(f, x) { return f[2].apply(f[1].apply(f[0].apply(x))); }

  // rc: {roll, pitch, yaw: -1..1 ; throttle: 0..1 (stick)}
  update(rc, quad) {
    const c = this.cfg;
    const dt = this.dt;

    // ---------------- giroscópio (com ruído residual pós filtro de RPM), °/s na convenção BF
    const w = quad.w;
    const raw = [-w[2] * RAD2DEG, w[0] * RAD2DEG, -w[1] * RAD2DEG];
    let vib = 0;
    for (const r of quad.rotors) vib += Math.abs(r.omega);
    vib = vib / 4 / 9000;
    for (let i = 0; i < 3; i++) {
      const noisy = raw[i] + this.rng.gauss() * (c.gyroNoiseDps + 1.5 * vib);
      this.gyro[i] = this.gyroF2[i].apply(this.gyroF1[i].apply(noisy));
    }

    // ---------------- RC suavizado
    const sm = [rc.roll, rc.pitch, rc.yaw].map((x, i) => this.smooth3(this.rcF[i], x));
    const stickThr = clamp(this.smooth3(this.rcF[3], rc.throttle), 0, 1);
    this.stickThrottle = stickThr;
    this.throttle = stickToThrottle(c, stickThr);

    if (this.armed && !this.airmodeActive && stickThr > (c.airmodeStartThrottle ?? 0)) this.airmodeActive = true;

    // ---------------- setpoints
    const sp = [
      stickToRate(c, 'roll', sm[0]),
      stickToRate(c, 'pitch', -sm[1]), // stick para frente = nariz para baixo
      stickToRate(c, 'yaw', sm[2]),
    ];
    if (this.mode === 'angle' || this.mode === 'horizon') {
      const u = qRotateInv(quad.q, [0, 1, 0]);
      const cur = [Math.atan2(-u[0], u[1]) * RAD2DEG, Math.atan2(-u[2], u[1]) * RAD2DEG];
      const stickMax = Math.max(Math.abs(sm[0]), Math.abs(sm[1]));
      for (let i = 0; i < 2; i++) {
        const stick = i === 0 ? sm[0] : -sm[1];
        const target = stick * c.angleLimitDeg;
        const levelRate = clamp((target - cur[i]) * c.angleStrength * 0.1, -600, 600);
        if (this.mode === 'angle') sp[i] = levelRate;
        else {
          const k = clamp(1 - stickMax / 0.75, 0, 1) * Math.min(1, c.horizonLevelStrength / 50);
          sp[i] = sp[i] * (1 - k) + levelRate * k;
        }
      }
    }
    this.setpoint = sp;

    if (!this.armed) {
      this.iterm = [0, 0, 0];
      this.duties = [0, 0, 0, 0];
      this.prevSp = sp.slice();
      return this.duties;
    }

    if (this.turtle) return this.crashFlip(sm);

    // ---------------- throttle: boost e anti-gravity
    const thrLp = this.boostF.apply(this.throttle);
    const motorThrottle = clamp(this.throttle + (c.throttleBoost ?? 0) * (this.throttle - thrLp), 0, 1);
    let agI = 1, agP = 1;
    if (c.antiGravity) {
      const hp = Math.abs(this.throttle - this.agF.apply(this.throttle));
      const mag = clamp(this.agMagF.apply(hp) * 10, 0, 1);
      agI = 1 + (c.antiGravityGain / 10) * mag;
      agP = 1 + 0.5 * (c.antiGravityPGain / 100) * mag;
    }

    // ---------------- D-term LPF1 dinâmico (como dynLpfCutoffFreq do BF)
    if (c.dtermLpfDynMaxHz > c.dtermLpfHz) {
      const e = (c.dtermLpfDynExpo ?? 5) / 10;
      const t = motorThrottle;
      const curve = t * (1 - t) * e + t;
      const hz = c.dtermLpfHz + (c.dtermLpfDynMaxHz - c.dtermLpfHz) * curve;
      if (Math.abs(hz - this.dtermCutoff) > 0.5) {
        this.dtermCutoff = hz;
        for (const f of this.dF1) f.setCutoff(hz, dt);
      }
    }

    // ---------------- PID
    const tpa = motorThrottle > c.tpaBreakpoint
      ? 1 - c.tpaRate * (motorThrottle - c.tpaBreakpoint) / (1 - c.tpaBreakpoint)
      : 1;
    const axes = ['roll', 'pitch', 'yaw'];
    const airmodeOn = c.airmode && this.airmodeActive;
    // Sem airmode ativo e com throttle no mínimo, o BF zera o I-term
    const itermActive = airmodeOn || stickThr > 0.05;
    for (let i = 0; i < 3; i++) {
      const [kp, ki, kdMax, kf, kdMin] = c.pid[axes[i]];
      const g = this.gyro[i];
      const err = sp[i] - g;
      let P = kp * PTERM_SCALE * err * (i < 2 ? agP : 1);
      if (i === 2) P = this.yawPF.apply(P);

      const spLp = this.relaxF[i].apply(sp[i]);
      const hp = Math.abs(sp[i] - spLp);
      const relax = i < 2 ? Math.max(0, 1 - hp / 40) : 1;
      if (itermActive) this.iterm[i] += ki * ITERM_SCALE * err * relax * agI * dt;
      else this.iterm[i] = 0;
      this.iterm[i] = clamp(this.iterm[i], -c.itermLimit, c.itermLimit);

      const gd = this.dF2[i].apply(this.dF1[i].apply(g));
      const dGyro = (gd - this.prevGyroD[i]) / dt;
      this.prevGyroD[i] = gd;
      const act = this.dBoostF[i].apply(Math.abs(dGyro) / 2000 + Math.abs(sp[i] - this.prevSp[i]) / dt / 4000);
      const kd = kdMin > 0 && kdMin < kdMax ? kdMin + (kdMax - kdMin) * clamp(act, 0, 1) : kdMax;
      const D = -kd * DTERM_SCALE * dGyro * tpa;

      const dSp = this.ffF[i].apply((sp[i] - this.prevSp[i]) / dt);
      const F = kf * FF_SCALE * dSp * 0.01;
      this.prevSp[i] = sp[i];

      const lim = i === 2 ? c.pidSumLimitYaw : c.pidSumLimit;
      this.pidOut[i] = clamp(P + this.iterm[i] + D + F, -lim, lim) / 1000;
    }

    // ---------------- Mixer QuadX + airmode (como mixer.c do Betaflight)
    const mix = this.motorMix;
    let mMax = -Infinity, mMin = Infinity;
    for (let m = 0; m < 4; m++) {
      const k = this.mixer[m];
      mix[m] = this.pidOut[0] * k[0] + this.pidOut[1] * k[1] + this.pidOut[2] * k[2];
      if (mix[m] > mMax) mMax = mix[m];
      if (mix[m] < mMin) mMin = mix[m];
    }
    let throttle = motorThrottle;
    const range = mMax - mMin;
    if (range > 1) {
      for (let m = 0; m < 4; m++) mix[m] /= range;
      mMax /= range; mMin /= range;
      if (airmodeOn) throttle = 0.5;
    } else if (airmodeOn || throttle > 0.5) {
      throttle = clamp(throttle, -mMin, 1 - mMax);
    }
    for (let m = 0; m < 4; m++) {
      const out = clamp(mix[m] + throttle, 0, 1) * c.motorOutputLimit;
      this.duties[m] = c.motorIdle + (1 - c.motorIdle) * out;
    }
    return this.duties;
  }

  // FLIP OVER AFTER CRASH (turtle): motores girando ao contrário, escolhidos pelo stick.
  // Segue applyFlipOverAfterCrashModeToMotors() do Betaflight 4.5.
  crashFlip(sm) {
    const c = this.cfg;
    const [roll, pitch, yaw] = sm;
    const ar = Math.abs(roll), ap = Math.abs(pitch), ay = Math.abs(yaw);
    let sP = pitch < 0 ? 1 : -1;
    let sR = roll < 0 ? 1 : -1;
    let sY = (yaw < 0 ? 1 : -1) * (c.yawMotorsReversed ? 1 : -1);
    let len = Math.hypot(ap, ar);
    if (ay > Math.max(ap, ar)) { sP = 0; sR = 0; len = ay; } else sY = 0;
    const cosPhi = len > 0 ? (ap + ar) / (Math.SQRT2 * len) : 0;
    if (cosPhi < Math.sqrt(3) / 2) { if (ar > ap) sP = 0; else sR = 0; }
    const minStick = 0.15;
    let power = Math.max(0, len - minStick) / (1 - minStick);
    const e = (c.crashflipExpo ?? 35) / 100;
    power = power * (1 - e) + power * power * power * e;
    for (let m = 0; m < 4; m++) {
      const k = this.bfMixer[m];
      let n = sP * k[1] + sR * k[0] + sY * k[2];
      if (n < 0) n = c.crashflipMotorPercent > 0 ? -n * c.crashflipMotorPercent / 100 : 0;
      n = Math.min(1, power * n);
      this.duties[m] = n > 0.01 ? -(c.motorIdle + (1 - c.motorIdle) * n) : 0;
    }
    this.iterm = [0, 0, 0];
    return this.duties;
  }

  // flipOver: modo FLIP OVER AFTER CRASH ativo no momento de armar
  tryArm(rc, quad, flipOver = false) {
    if (this.armed) return true;
    if (rc.throttle > 0.05) { this.armBlock = 'THROTTLE'; return false; }
    if (!flipOver) {
      const up = qRotateInv(quad.q, [0, 1, 0]);
      const tilt = Math.acos(clamp(up[1], -1, 1)) * RAD2DEG;
      if (tilt > this.cfg.smallAngleDeg) { this.armBlock = 'ANGLE'; return false; }
    }
    this.armBlock = '';
    this.armed = true;
    this.turtle = flipOver;
    this.airmodeActive = false;
    this.iterm = [0, 0, 0];
    return true;
  }

  disarm() { this.armed = false; this.turtle = false; }
}
