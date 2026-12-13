// Motor BLDC + ESC (modelo médio) + hélice dutada.
//
// Elétrico (indutância desprezada, ESC com PWM complementar = frenagem ativa):
//   I = (d·Vbus - Ke·ω) / R            limitado a ±I_lim do ESC
//   I_bus = d·I / η_esc                (negativo = regeneração)
// Mecânico:
//   J·dω/dt = Kt·(I - I0·sgn) - Q_aero
// Aerodinâmica (teoria do elemento de pá simplificada, coeficientes lineares em J):
//   T = kT·ω² - (2π·kT/(D·J0T))·ω·v_ax
//   Q = kQ·ω² - (2π·kQ/(D·J0Q))·ω·v_ax
//   v_ax = velocidade do ar ao longo do eixo do rotor (positivo = subindo)
// Anel de vórtice (prop wash): ao descer no próprio fluxo, perde empuxo e
// gera turbulência (ruído colorido), que o PID precisa combater.

import { AIR_DENSITY, PROP, MOTOR, AERO } from './params.js';
import { clamp } from './math.js';

export class Rotor {
  constructor(spin, rng) {
    this.spin = spin; // +1 anti-horário visto de cima
    this.rng = rng;
    const Ke = 60 / (2 * Math.PI * MOTOR.kv);
    this.Ke = Ke;
    this.Kt = Ke;
    this.omega = 0;
    this.current = 0;
    this.busCurrent = 0;
    this.thrust = 0;
    this.torqueEM = 0;
    this.vrs = 0;
    this.turb = 0; // ruído de turbulência filtrado
    this.area = Math.PI * PROP.ductRadius * PROP.ductRadius;
    this.kTv = (2 * Math.PI * PROP.kT) / (PROP.diameter * PROP.J0thrust);
    this.kQv = (2 * Math.PI * PROP.kQ) / (PROP.diameter * PROP.J0torque);
  }

  reset() {
    this.omega = 0; this.current = 0; this.busCurrent = 0; this.thrust = 0;
    this.torqueEM = 0; this.vrs = 0; this.turb = 0;
  }

  get rpm() { return (this.omega * 60) / (2 * Math.PI); }

  // duty: 0..1 (já com idle); negativo = rotação reversa (turtle / DShot 3D);
  // 0 = ESC desligado (motor gira livre).
  step(duty, vBus, vAxial, groundFactor, dt) {
    const w = this.omega;
    // ---- elétrico
    let I;
    if (duty === 0) {
      I = 0; // ESC desarmado: sem acionamento (diodos bloqueiam back-EMF < Vbus)
    } else {
      I = (duty * vBus - this.Ke * w) / MOTOR.resistance;
      I = clamp(I, -MOTOR.escCurrentLimit, MOTOR.escCurrentLimit);
    }
    this.current = I;
    const ad = Math.abs(duty);
    const pIn = duty * I; // sinal: potência que sai da bateria
    this.busCurrent = pIn >= 0 ? (ad * Math.abs(I)) / MOTOR.escEfficiency : -(ad * Math.abs(I)) * MOTOR.escEfficiency;

    // ---- aerodinâmica
    let T, Q;
    if (w >= 0) {
      T = PROP.kT * w * w - this.kTv * w * vAxial;
      Q = PROP.kQ * w * w - this.kQv * w * vAxial;
      T = clamp(T, 0, 1.6 * PROP.kT * w * w + 1e-9);
      Q = Math.max(Q, 0.15 * PROP.kQ * w * w);
    } else {
      // hélice girando ao contrário: perfil invertido, ~55% do empuxo, para baixo
      T = -0.55 * PROP.kT * w * w;
      Q = -0.8 * PROP.kQ * w * w;
    }

    // Anel de vórtice: razão de descida relativa à velocidade induzida de pairado
    let eta = 0;
    if (T > 0) {
      const vi = Math.sqrt(Math.max(T, 1e-4) / (2 * AIR_DENSITY * this.area));
      const r = -vAxial / vi;
      if (r > 0) eta = Math.exp(-((r - 0.9) * (r - 0.9)) / (0.5 * 0.5));
    }
    this.vrs = eta;
    // ruído colorido ~ 25 Hz
    const a = Math.min(1, dt * 2 * Math.PI * 25);
    this.turb += a * (this.rng.gauss() * 2.2 - this.turb);
    if (T > 0) {
      T *= (1 - AERO.vrsThrustLoss * eta) * (1 + AERO.vrsTurbulence * eta * this.turb);
      T *= groundFactor;
      if (T < 0) T = 0;
    }

    // ---- mecânico
    const friction = this.Kt * MOTOR.noLoadCurrent * clamp(w, -1, 1);
    const tEM = this.Kt * I;
    this.torqueEM = tEM;
    let wn = w + ((tEM - friction - Q) / MOTOR.rotorInertia) * dt;
    if (duty >= 0 && w >= 0 && wn < 0) wn = 0;
    if (duty <= 0 && w <= 0 && wn > 0) wn = 0;
    this.omega = wn;
    this.thrust = T;
    this.aeroTorque = Q;
    return T;
  }
}
