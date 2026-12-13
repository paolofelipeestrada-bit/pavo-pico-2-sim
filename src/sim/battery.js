// Modelo de bateria: circuito equivalente de Thevenin de 1ª ordem.
//   V_term = OCV(SoC)·N - I·R0(SoC) - V_pol
//   dV_pol/dt = (I·R1 - V_pol) / tau1
// A resistência cresce com o pack vazio (efeito típico de LiPo/LiHV).

export class Battery {
  constructor(spec, startSoc = 1.0) {
    this.spec = spec;
    this.reset(startSoc);
  }

  reset(soc = 1.0) {
    this.soc = soc;
    this.vPol = 0;
    this.current = 0;
    this.mAhUsed = 0;
    this.energyWh = 0;
    this.voltage = this.ocv() * this.spec.cells;
    this.minVoltage = this.voltage;
  }

  ocvCell(soc = this.soc) {
    const t = this.spec.ocv;
    if (soc <= t[0][0]) return t[0][1];
    for (let i = 1; i < t.length; i++) {
      if (soc <= t[i][0]) {
        const [s0, v0] = t[i - 1];
        const [s1, v1] = t[i];
        return v0 + ((v1 - v0) * (soc - s0)) / (s1 - s0);
      }
    }
    return t[t.length - 1][1];
  }

  ocv() { return this.ocvCell(); }

  r0() {
    const d = 1 - this.soc;
    return this.spec.r0 * (1 + 1.2 * d * d * d);
  }

  // Tensão nos terminais para uma corrente prevista (sem avançar o estado).
  terminalVoltage(current) {
    const v = this.ocvCell() * this.spec.cells - current * this.r0() - this.vPol;
    return Math.max(0, v);
  }

  step(current, dt) {
    this.current = current;
    const s = this.spec;
    this.vPol += ((current * s.r1 - this.vPol) / s.tau1) * dt;
    const ah = (current * dt) / 3600;
    this.soc = Math.max(0, Math.min(1, this.soc - ah / s.capacityAh));
    this.mAhUsed += ah * 1000;
    this.voltage = this.terminalVoltage(current);
    this.energyWh += (this.voltage * current * dt) / 3600;
    if (this.voltage < this.minVoltage) this.minVoltage = this.voltage;
    return this.voltage;
  }

  get cellVoltage() { return this.voltage / this.spec.cells; }
}
