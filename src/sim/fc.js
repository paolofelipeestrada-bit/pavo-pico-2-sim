// Controladora de voo que imita o Betaflight 4.5 (F4 2-3S 20A AIO do Pico II).
// - Rates "Actual" (padrão do BF 4.x) e "Betaflight" clássicas.
// - PID com as mesmas escalas internas do Betaflight (PTERM_SCALE etc.),
//   então os números do Betaflight Configurator têm o mesmo "peso" aqui.
// - Filtros PT1 de giro e D-term, suavização de RC, feedforward, iterm_relax,
//   TPA no D, D-min/D-max, airmode e mixer QuadX.
// - Modos: ACRO (rate), ANGLE e HORIZON.

import { PT1, clamp, qRotateInv, RAD2DEG } from './math.js';

const PTERM_SCALE = 0.032029;
const ITERM_SCALE = 0.244381;
const DTERM_SCALE = 0.000529;
const FF_SCALE = 0.013754;

export function defaultFcConfig() {
  return {
    pid: {
      // [P, I, D(max), F, Dmin]  — padrões do Betaflight 4.5
      roll: [45, 80, 40, 120, 30],
      pitch: [47, 84, 46, 125, 34],
      yaw: [45, 80, 0, 120, 0],
    },
    rates: {
      type: 'actual', // 'actual' | 'betaflight'
      // actual: center sensitivity (°/s), max rate (°/s), expo (0..1)
      roll: { center: 70, max: 670, expo: 0 },
      pitch: { center: 70, max: 670, expo: 0 },
      yaw: { center: 70, max: 670, expo: 0 },
      // betaflight: rcRate, superRate, expo
      bf: {
        roll: { rc: 1.0, sr: 0.7, expo: 0 },
        pitch: { rc: 1.0, sr: 0.7, expo: 0 },
        yaw: { rc: 1.0, sr: 0.7, expo: 0 },
      },
    },
    throttleMid: 0.5,
    throttleExpo: 0,
    motorIdle: 0.055, // dshot_idle_value 550
    motorOutputLimit: 1.0,
    airmode: true,
    gyroLpfHz: 250,
    gyroLpf2Hz: 500,
    dtermLpfHz: 75,
    dtermLpf2Hz: 150,
    rcSmoothingHz: 40,
    ffSmoothingHz: 15,
    tpaRate: 0.65,
    tpaBreakpoint: 0.35,
    itermLimit: 400,
    pidSumLimit: 500,
    pidSumLimitYaw: 400,
    angleLimitDeg: 60,
    angleStrength: 50,
    horizonLevelStrength: 50,
    smallAngleDeg: 180, // ângulo máximo para armar (BetaFPV costuma liberar)
    gyroNoiseDps: 0.6,
  };
}

function actualRate(x, r) {
  const ax = Math.abs(x);
  const expof = ax * (Math.pow(x, 5) * r.expo + x * (1 - r.expo));
  const center = r.center;
  const stickMovement = Math.max(0, r.max - center);
  return x * center + stickMovement * expof;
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

export class FlightController {
  constructor(cfg, dt, rng) {
    this.cfg = cfg;
    this.dt = dt;
    this.rng = rng;
    this.mixer = null;
    this.reset();
  }

  setupMixer(motorPos, spins) {
    // coeficientes por motor: [roll, pitch, yaw] (convenção: roll direita +, nariz para cima +, yaw direita +)
    this.mixer = motorPos.map((p, i) => [-Math.sign(p[0]), -Math.sign(p[2]), spins[i]]);
  }

  reset() {
    const dt = this.dt;
    const c = this.cfg;
    this.armed = false;
    this.mode = 'acro';
    this.gyroF1 = [0, 1, 2].map(() => new PT1(c.gyroLpfHz, dt));
    this.gyroF2 = [0, 1, 2].map(() => new PT1(c.gyroLpf2Hz, dt));
    this.dF1 = [0, 1, 2].map(() => new PT1(c.dtermLpfHz, dt));
    this.dF2 = [0, 1, 2].map(() => new PT1(c.dtermLpf2Hz, dt));
    this.rcF = [0, 1, 2, 3].map(() => [new PT1(c.rcSmoothingHz, dt), new PT1(c.rcSmoothingHz, dt), new PT1(c.rcSmoothingHz, dt)]);
    this.ffF = [0, 1, 2].map(() => new PT1(c.ffSmoothingHz, dt));
    this.relaxF = [0, 1, 2].map(() => new PT1(15, dt));
    this.dBoostF = [0, 1, 2].map(() => new PT1(10, dt));
    this.iterm = [0, 0, 0];
    this.prevGyroD = [0, 0, 0];
    this.prevSp = [0, 0, 0];
    this.setpoint = [0, 0, 0];
    this.gyro = [0, 0, 0];
    this.pidOut = [0, 0, 0];
    this.motorMix = [0, 0, 0, 0];
    this.duties = [0, 0, 0, 0];
    this.throttle = 0;
  }

  smooth3(f, x) { return f[2].apply(f[1].apply(f[0].apply(x))); }

  // rc: {roll, pitch, yaw: -1..1 ; throttle: 0..1}
  // quad: estado físico (para giro e atitude)
  update(rc, quad) {
    const c = this.cfg;
    const dt = this.dt;

    // ---------------- giroscópio (com ruído) em °/s na convenção BF
    const w = quad.w;
    const raw = [-w[2] * RAD2DEG, w[0] * RAD2DEG, -w[1] * RAD2DEG];
    let vib = 0;
    for (const r of quad.rotors) vib += r.omega;
    vib = (vib / 4) / 9000; // 0..1 aprox
    for (let i = 0; i < 3; i++) {
      const noisy = raw[i] + this.rng.gauss() * (c.gyroNoiseDps + 1.5 * vib);
      this.gyro[i] = this.gyroF2[i].apply(this.gyroF1[i].apply(noisy));
    }

    // ---------------- RC suavizado
    const sticks = [rc.roll, rc.pitch, rc.yaw];
    const sm = sticks.map((x, i) => this.smooth3(this.rcF[i], x));
    let thr = this.smooth3(this.rcF[3], rc.throttle);
    // throttle mid/expo (BF)
    const tm = c.throttleMid, te = c.throttleExpo;
    if (te > 0) {
      const t = thr - tm;
      const y = t < 0 ? tm : 1 - tm;
      thr = tm + t * (1 - te + te * (t * t) / (y * y));
    }
    this.throttle = clamp(thr, 0, 1);

    // ---------------- setpoints
    let sp = [
      stickToRate(c, 'roll', sm[0]),
      stickToRate(c, 'pitch', -sm[1]), // stick para frente = nariz para baixo
      stickToRate(c, 'yaw', sm[2]),
    ];
    if (this.mode === 'angle' || this.mode === 'horizon') {
      const u = qRotateInv(quad.q, [0, 1, 0]);
      const rollAng = Math.atan2(-u[0], u[1]) * RAD2DEG;
      const pitchAng = Math.atan2(-u[2], u[1]) * RAD2DEG;
      const cur = [rollAng, pitchAng];
      for (let i = 0; i < 2; i++) {
        const stick = i === 0 ? sm[0] : -sm[1];
        const target = stick * c.angleLimitDeg;
        const levelRate = clamp((target - cur[i]) * c.angleStrength * 0.1, -600, 600);
        if (this.mode === 'angle') sp[i] = levelRate;
        else {
          const k = clamp(1 - Math.max(Math.abs(sm[0]), Math.abs(sm[1])) / 0.75, 0, 1) * (c.horizonLevelStrength / 50);
          const blend = Math.min(1, k);
          sp[i] = sp[i] * (1 - blend) + levelRate * blend;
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

    // ---------------- PID
    const tpa = this.throttle > c.tpaBreakpoint
      ? 1 - c.tpaRate * (this.throttle - c.tpaBreakpoint) / (1 - c.tpaBreakpoint)
      : 1;
    const axes = ['roll', 'pitch', 'yaw'];
    // I-term só acumula de verdade quando "no ar" (airmode ativa com throttle > ~ 5%)
    const airborne = this.throttle > 0.05 || !c.airmode;
    for (let i = 0; i < 3; i++) {
      const [kp, ki, kdMax, kf, kdMin] = c.pid[axes[i]];
      const g = this.gyro[i];
      const err = sp[i] - g;
      const P = kp * PTERM_SCALE * err;

      // iterm_relax (setpoint high-pass)
      const spLp = this.relaxF[i].apply(sp[i]);
      const hp = Math.abs(sp[i] - spLp);
      const relax = i < 2 ? Math.max(0, 1 - hp / 40) : 1;
      if (airborne) this.iterm[i] += ki * ITERM_SCALE * err * relax * dt;
      else this.iterm[i] *= 0.995;
      this.iterm[i] = clamp(this.iterm[i], -c.itermLimit, c.itermLimit);

      // D on measurement, filtrado
      const gd = this.dF2[i].apply(this.dF1[i].apply(g));
      const dGyro = (gd - this.prevGyroD[i]) / dt;
      this.prevGyroD[i] = gd;
      // D-min → D-max: aumenta em manobras rápidas / prop wash
      const act = this.dBoostF[i].apply(Math.abs(dGyro) / 2000 + Math.abs(sp[i] - this.prevSp[i]) / dt / 4000);
      const kd = kdMin > 0 ? kdMin + (kdMax - kdMin) * clamp(act, 0, 1) : kdMax;
      const D = -kd * DTERM_SCALE * dGyro * tpa;

      // feedforward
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
    let throttle = this.throttle;
    const range = mMax - mMin;
    if (range > 1) {
      for (let m = 0; m < 4; m++) mix[m] /= range;
      if (c.airmode) throttle = 0.5;
      mMax /= range; mMin /= range;
    } else if (c.airmode || throttle > 0.5) {
      throttle = clamp(throttle, -mMin, 1 - mMax);
    }
    for (let m = 0; m < 4; m++) {
      const out = clamp(mix[m] + throttle, 0, 1) * c.motorOutputLimit;
      this.duties[m] = c.motorIdle + (1 - c.motorIdle) * out;
    }
    return this.duties;
  }

  tryArm(rc, quad) {
    if (this.armed) return true;
    if (rc.throttle > 0.05) { this.armBlock = 'THROTTLE'; return false; }
    const up = qRotateInv(quad.q, [0, 1, 0]);
    const tilt = Math.acos(clamp(up[1], -1, 1)) * RAD2DEG;
    if (tilt > this.cfg.smallAngleDeg) { this.armBlock = 'ANGLE'; return false; }
    this.armBlock = '';
    this.armed = true;
    this.iterm = [0, 0, 0];
    return true;
  }

  disarm() { this.armed = false; }
}
