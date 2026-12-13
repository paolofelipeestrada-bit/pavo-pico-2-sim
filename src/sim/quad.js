// Dinâmica de corpo rígido 6-DOF do Pavo Pico II.
//   m·dv/dt = R·(ΣT_i·ŷ + F_aero_corpo) + m·g
//   I·dω/dt = Στ - ω×(I·ω) - ω×h_rotores
// h_rotores = Σ s_i·J_r·ω_i·ŷ (momento angular das hélices → efeito giroscópico)
// O torque de reação de cada motor no frame é -s_i·τ_EM (inclui o "kick" de yaw
// quando o motor acelera/freia, que é forte em whoops com hélice de 3 pás).

import {
  AIR_DENSITY, AERO, GRAVITY, MOTOR, BATTERIES, VERSIONS,
  buildMassModel, motorPositions, motorSpin, PROP,
} from './params.js';
import { Rotor } from './rotor.js';
import { Battery } from './battery.js';
import { qRotate, qRotateInv, qIntegrate, cross, clamp, makeRng } from './math.js';
import { sphereContacts } from './world.js';

export class Quad {
  constructor(config, world, seed = 1) {
    this.world = world;
    this.rng = makeRng(seed);
    this.contacts = [];
    this.configure(config);
    this.reset();
  }

  configure(config) {
    this.config = config;
    const mm = buildMassModel(config.version, config.battery);
    this.mass = mm.mass;
    this.inertia = mm.inertia;
    this.cg = mm.cg;
    const raw = motorPositions();
    this.motorPos = raw.map((p) => [p[0] - mm.cg[0], 0.002 - mm.cg[1], p[2] - mm.cg[2]]);
    this.spins = motorSpin(config.propsOut);
    this.rotors = this.spins.map((s) => new Rotor(s, this.rng));
    this.battery = new Battery(BATTERIES[config.battery], config.batteryStartSoc ?? 1);
    this.vtxPowerW = VERSIONS[config.version].vtxPowerW;
    this.fcPowerW = 0.9; // FC + RX ELRS + LEDs
    // Pontos de colisão (esferas) no corpo, relativos ao CG
    const cg = mm.cg;
    this.colliders = [
      ...raw.map((p) => ({ p: [p[0] - cg[0], 0.004 - cg[1], p[2] - cg[2]], r: 0.026 })),
      { p: [0 - cg[0], -0.012 - cg[1], 0 - cg[2]], r: 0.012 },
      { p: [0 - cg[0], 0.022 - cg[1], -0.006 - cg[2]], r: 0.016 },
    ];
  }

  reset(pos = [0, 0.08, 0], yaw = 0) {
    this.pos = [...pos];
    this.vel = [0, 0, 0];
    this.q = [Math.cos(yaw / 2), 0, Math.sin(yaw / 2), 0];
    this.w = [0, 0, 0];
    this.acc = [0, 0, 0]; // aceleração específica (acelerômetro) no corpo
    for (const r of this.rotors) r.reset();
    this.busCurrent = 0;
    this.lastImpact = 0;
    this.maxImpact = 0;
    this.impactTime = -1;
    this.wind = [0, 0, 0];
    this.gust = [0, 0, 0];
    this.time = 0;
  }

  updateWind(dt) {
    const c = this.config;
    const sp = c.windSpeed || 0;
    const dir = ((c.windDir || 0) * Math.PI) / 180;
    // processo de Ornstein-Uhlenbeck para rajadas (aprox. Dryden)
    const sigma = sp * (c.gustiness ?? 0.3);
    const tau = 2.0;
    for (let i = 0; i < 3; i++) {
      this.gust[i] += (-this.gust[i] / tau) * dt + sigma * Math.sqrt((2 * dt) / tau) * this.rng.gauss() * (i === 1 ? 0.4 : 1);
    }
    // vento vem DE windDir → sopra para o lado oposto
    this.wind = [-Math.sin(dir) * sp + this.gust[0], this.gust[1], Math.cos(dir) * sp + this.gust[2]];
  }

  // duties: array[4] 0..1 (0 = ESC desligado)
  step(duties, dt) {
    this.time += dt;
    this.updateWind(dt);
    const m = this.mass;
    const I = this.inertia;
    const w = this.w;

    // velocidade do ar relativa no corpo
    const vRelW = [this.vel[0] - this.wind[0], this.vel[1] - this.wind[1], this.vel[2] - this.wind[2]];
    const vb = qRotateInv(this.q, vRelW);

    // Tensão do barramento a partir da corrente do passo anterior
    const vBus = this.battery.terminalVoltage(this.busCurrent);

    const F = [0, 0, 0];
    const tau = [0, 0, 0];
    let busI = 0;
    let sumOmega = 0;
    let hRotor = 0;
    const upW = qRotate(this.q, [0, 1, 0]);
    for (let i = 0; i < 4; i++) {
      const r = this.motorPos[i];
      const rot = this.rotors[i];
      // velocidade local do ar no rotor: v + ω×r
      const vr = [vb[0] + w[1] * r[2] - w[2] * r[1], vb[1] + w[2] * r[0] - w[0] * r[2], vb[2] + w[0] * r[1] - w[1] * r[0]];
      // efeito solo: altura do rotor acima do chão ao longo do eixo de empuxo
      const rw = qRotate(this.q, r);
      const h = this.pos[1] + rw[1] - this.world.groundY;
      let gf = 1;
      if (upW[1] > 0.5 && h > 0.005) {
        const k = PROP.diameter / 2 / (4 * h);
        gf = 1 / Math.max(0.7, 1 - k * k * upW[1]);
      }
      const T = rot.step(duties[i], vBus, vr[1], gf, dt);
      busI += rot.busCurrent;
      sumOmega += rot.omega;
      hRotor += rot.spin * MOTOR.rotorInertia * rot.omega;
      F[1] += T;
      // torque do empuxo: r × (0,T,0)
      tau[0] += -r[2] * T;
      tau[2] += r[0] * T;
      // reação do motor (yaw)
      const fr = rot.Kt * MOTOR.noLoadCurrent * clamp(rot.omega, -1, 1);
      tau[1] += -rot.spin * (rot.torqueEM - fr);
    }
    busI += (this.vtxPowerW + this.fcPowerW) / Math.max(vBus, 3);
    this.busCurrent = busI;
    this.battery.step(busI, dt);

    // Arrasto do corpo (quadrático por eixo) + arrasto de rotor (H-force)
    const q = 0.5 * AIR_DENSITY;
    const sp = Math.hypot(vb[0], vb[1], vb[2]);
    F[0] += -q * AERO.cdaX * vb[0] * sp - AERO.rotorDrag * sumOmega * vb[0];
    F[1] += -q * AERO.cdaY * vb[1] * sp;
    F[2] += -q * AERO.cdaZ * vb[2] * sp - AERO.rotorDrag * sumOmega * vb[2];

    // Amortecimento angular aerodinâmico
    tau[0] -= AERO.angularDamping * w[0];
    tau[1] -= AERO.angularDamping * 0.5 * w[1];
    tau[2] -= AERO.angularDamping * w[2];

    // Euler: I·dω/dt = τ - ω×(Iω) - ω×h
    const Iw = [I[0] * w[0], I[1] * w[1], I[2] * w[2]];
    const h = [0, hRotor, 0];
    const g1 = cross(w, Iw);
    const g2 = cross(w, h);
    for (let k = 0; k < 3; k++) w[k] += ((tau[k] - g1[k] - g2[k]) / I[k]) * dt;

    // Translação
    const Fw = qRotate(this.q, F);
    const a = [Fw[0] / m, Fw[1] / m - GRAVITY, Fw[2] / m];
    this.acc = qRotateInv(this.q, [a[0], a[1] + GRAVITY, a[2]]);
    for (let k = 0; k < 3; k++) {
      this.vel[k] += a[k] * dt;
      this.pos[k] += this.vel[k] * dt;
    }
    this.q = qIntegrate(this.q, w, dt);

    this.collide();
  }

  // Contatos resolvidos por impulsos sequenciais (Projected Gauss-Seidel) com
  // impulso acumulado, restituição e atrito de Coulomb. Resolver todos os contatos
  // juntos evita que uma queda plana vire uma cambalhota artificial.
  collide() {
    const invI = [1 / this.inertia[0], 1 / this.inertia[1], 1 / this.inertia[2]];
    const invM = 1 / this.mass;
    const list = [];
    for (const c of this.colliders) {
      const rw = qRotate(this.q, c.p);
      const center = [this.pos[0] + rw[0], this.pos[1] + rw[1], this.pos[2] + rw[2]];
      for (const ct of sphereContacts(this.world, center, c.r, this.contacts)) {
        const n = ct.n;
        list.push({ n, depth: ct.depth, r: [rw[0] - n[0] * c.r, rw[1] - n[1] * c.r, rw[2] - n[2] * c.r], jn: 0, jt: [0, 0, 0] });
      }
    }
    if (!list.length) return;

    // correção de posição (sem empilhar correções na mesma direção)
    const D = [0, 0, 0];
    for (const ct of list) {
      const need = Math.min(ct.depth, 0.05) - (D[0] * ct.n[0] + D[1] * ct.n[1] + D[2] * ct.n[2]);
      if (need > 0) for (let k = 0; k < 3; k++) D[k] += ct.n[k] * need;
    }
    for (let k = 0; k < 3; k++) this.pos[k] += D[k] * 0.9;

    const velAt = (r) => {
      const wW = qRotate(this.q, this.w);
      return [
        this.vel[0] + wW[1] * r[2] - wW[2] * r[1],
        this.vel[1] + wW[2] * r[0] - wW[0] * r[2],
        this.vel[2] + wW[0] * r[1] - wW[1] * r[0],
      ];
    };
    const effInv = (r, dir) => {
      const b = qRotateInv(this.q, cross(r, dir));
      const t = qRotate(this.q, [b[0] * invI[0], b[1] * invI[1], b[2] * invI[2]]);
      const k = cross(t, r);
      return invM + (k[0] * dir[0] + k[1] * dir[1] + k[2] * dir[2]);
    };
    const apply = (r, J) => {
      for (let k = 0; k < 3; k++) this.vel[k] += J[k] * invM;
      const dL = qRotateInv(this.q, cross(r, J));
      for (let k = 0; k < 3; k++) this.w[k] += dL[k] * invI[k];
    };

    for (const ct of list) {
      const vc = velAt(ct.r);
      ct.vn0 = vc[0] * ct.n[0] + vc[1] * ct.n[1] + vc[2] * ct.n[2];
      ct.kn = effInv(ct.r, ct.n);
      if (-ct.vn0 > this.maxImpact) this.maxImpact = -ct.vn0;
      if (-ct.vn0 > this.lastImpact || this.time - this.impactTime > 0.3) {
        if (-ct.vn0 > 0.3) { this.lastImpact = -ct.vn0; this.impactTime = this.time; }
      }
    }
    const MU = 0.5;
    for (let it = 0; it < 12; it++) {
      for (const ct of list) {
        const n = ct.n;
        let vc = velAt(ct.r);
        const vn = vc[0] * n[0] + vc[1] * n[1] + vc[2] * n[2];
        const e = ct.vn0 < -0.6 ? 0.3 : 0;
        const target = ct.vn0 < 0 ? -e * ct.vn0 : 0;
        const acc = Math.max(0, ct.jn + (target - vn) / ct.kn);
        const dj = acc - ct.jn;
        ct.jn = acc;
        if (dj !== 0) apply(ct.r, [n[0] * dj, n[1] * dj, n[2] * dj]);
        // atrito
        vc = velAt(ct.r);
        const vn2 = vc[0] * n[0] + vc[1] * n[1] + vc[2] * n[2];
        const vt = [vc[0] - vn2 * n[0], vc[1] - vn2 * n[1], vc[2] - vn2 * n[2]];
        const vtl = Math.hypot(vt[0], vt[1], vt[2]);
        if (vtl < 1e-7) continue;
        const tdir = [vt[0] / vtl, vt[1] / vtl, vt[2] / vtl];
        const kt = effInv(ct.r, tdir);
        const want = [ct.jt[0] - (tdir[0] * vtl) / kt, ct.jt[1] - (tdir[1] * vtl) / kt, ct.jt[2] - (tdir[2] * vtl) / kt];
        const wl = Math.hypot(want[0], want[1], want[2]);
        const maxF = MU * ct.jn;
        if (wl > maxF) for (let k = 0; k < 3; k++) want[k] *= maxF / wl;
        const dJ = [want[0] - ct.jt[0], want[1] - ct.jt[1], want[2] - ct.jt[2]];
        ct.jt = want;
        apply(ct.r, dJ);
      }
    }
    for (let k = 0; k < 3; k++) this.w[k] = clamp(this.w[k], -200, 200);
  }

  get speed() { return Math.hypot(this.vel[0], this.vel[1], this.vel[2]); }
  get thrustTotal() { return this.rotors.reduce((s, r) => s + r.thrust, 0); }
}
