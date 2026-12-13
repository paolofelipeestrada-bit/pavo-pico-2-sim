import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Simulator } from '../src/sim/simulator.js';
import { defaultConfig, buildMassModel, GRAVITY, BATTERIES } from '../src/sim/params.js';
import { defaultFcConfig, stickToRate } from '../src/sim/fc.js';
import { Battery } from '../src/sim/battery.js';

function newSim(over = {}, y = 5) {
  const sim = new Simulator({ ...defaultConfig(), ...over }, defaultFcConfig());
  sim.quad.pos = [0, y, 0];
  return sim;
}

function run(sim, seconds, rc) {
  const n = Math.round(seconds * 4000);
  for (let i = 0; i < n; i++) {
    sim.rc = typeof rc === 'function' ? rc(sim) : rc;
    sim.stepOnce();
  }
}

// controlador de altitude externo (simula o piloto segurando altura)
const holdAlt = (z0) => {
  let integ = 0;
  return (sim) => {
    const e = z0 - sim.quad.pos[1];
    integ += e / 4000;
    return { roll: 0, pitch: 0, yaw: 0, throttle: Math.min(1, Math.max(0, 0.36 + 0.25 * e - 0.15 * sim.quad.vel[1] + 0.1 * integ)) };
  };
};

test('peso total com O4 + LAVA II 580 ≈ 82,9 g', () => {
  const mm = buildMassModel('o4', 'lava2_580');
  assert.ok(Math.abs(mm.mass - 0.0829) < 0.0005, `massa ${mm.mass}`);
});

test('empuxo estático por motor ≈ 85–95 g (T/W seco ≈ 6,35:1 da BetaFPV)', () => {
  const sim = newSim({}, 50);
  for (let i = 0; i < 2400; i++) {
    sim.quad.vel = [0, 0, 0]; sim.quad.w = [0, 0, 0]; sim.quad.q = [1, 0, 0, 0];
    sim.quad.step([1, 1, 1, 1], sim.dt);
  }
  const g = (sim.quad.thrustTotal / GRAVITY) * 1000 / 4;
  assert.ok(g > 85 && g < 95, `empuxo ${g} g/motor`);
});

test('pairado: throttle 30–45%, corrente 3–4,5 A', () => {
  const sim = newSim();
  sim.fc.armed = true; sim.fc.mode = 'angle';
  run(sim, 6, holdAlt(5));
  assert.ok(Math.abs(sim.quad.pos[1] - 5) < 0.2);
  assert.ok(sim.fc.throttle > 0.30 && sim.fc.throttle < 0.45, `thr ${sim.fc.throttle}`);
  assert.ok(sim.quad.busCurrent > 3 && sim.quad.busCurrent < 4.5, `I ${sim.quad.busCurrent}`);
});

test('autonomia em pairado com LAVA II 580 perto de 7:40 (±15%)', () => {
  const sim = newSim();
  sim.fc.armed = true; sim.fc.mode = 'angle';
  const ctl = holdAlt(5);
  let t = 0;
  while (sim.quad.battery.cellVoltage > 3.4 && t < 900) { run(sim, 1, ctl); t += 1; }
  assert.ok(Math.abs(t - 460) / 460 < 0.15, `autonomia ${t}s`);
});

test('modo ANGLE nivela sozinho', () => {
  const sim = newSim();
  sim.fc.armed = true; sim.fc.mode = 'angle';
  const a = 0.5;
  sim.quad.q = [Math.cos(a / 2), 0, 0, Math.sin(a / 2)];
  run(sim, 1.5, holdAlt(5));
  const q = sim.quad.q;
  const tilt = 2 * Math.acos(Math.min(1, Math.hypot(q[0], q[2])));
  assert.ok(tilt < 0.05, `inclinação ${tilt}`);
});

test('resposta de roll em ACRO: rápida e sem oscilar', () => {
  const sim = newSim();
  sim.fc.armed = true; sim.fc.mode = 'acro';
  run(sim, 0.5, { roll: 0, pitch: 0, yaw: 0, throttle: 0.36 });
  let t90 = -1, peak = 0, err2 = 0, n = 0;
  const target = stickToRate(sim.fc.cfg, 'roll', 0.7);
  for (let i = 0; i < 1600; i++) {
    sim.rc = { roll: 0.7, pitch: 0, yaw: 0, throttle: 0.36 };
    sim.stepOnce();
    const r = sim.fc.gyro[0], sp = sim.fc.setpoint[0];
    if (t90 < 0 && r > 0.9 * target) t90 = i / 4000;
    peak = Math.max(peak, r);
    if (i > 800) { err2 += (r - sp) ** 2; n++; }
  }
  const sp = sim.fc.setpoint[0];
  assert.ok(t90 > 0 && t90 < 0.06, `t90 ${t90}`);
  assert.ok(peak < sp * 1.25, `overshoot ${peak}/${sp}`);
  assert.ok(Math.sqrt(err2 / n) < 8, `rms ${Math.sqrt(err2 / n)}`);
});

test('queda de 2 m: para no chão em pé, sem explodir', () => {
  const sim = newSim({}, 2);
  run(sim, 4, { roll: 0, pitch: 0, yaw: 0, throttle: 0 });
  const q = sim.quad;
  // cai sobre a plataforma de 5 cm
  assert.ok(q.pos[1] > 0.05 && q.pos[1] < 0.1, `y ${q.pos[1]}`);
  assert.ok(Math.abs(q.q[1]) < 0.05 && Math.abs(q.q[3]) < 0.05, 'em pé');
  assert.ok(q.speed < 0.05, `v ${q.speed}`);
  assert.ok(q.maxImpact > 5, 'impacto registrado');
});

test('não arma com throttle alto', () => {
  const sim = newSim();
  assert.equal(sim.fc.tryArm({ throttle: 0.5 }, sim.quad), false);
  assert.equal(sim.fc.tryArm({ throttle: 0.0 }, sim.quad), true);
});

test('rates iguais às do Betaflight', () => {
  const fc = defaultFcConfig();
  assert.ok(Math.abs(stickToRate(fc, 'roll', 1) - 670) < 1e-6);
  assert.ok(Math.abs(stickToRate(fc, 'roll', 0.5) - (35 + 600 * 0.5 * 0.5)) < 1e-6);
  fc.rates.type = 'betaflight';
  assert.ok(Math.abs(stickToRate(fc, 'roll', 1) - 666.67) < 0.1);
});

test('bateria: sag sob carga e recuperação', () => {
  const b = new Battery(BATTERIES.lava2_580, 1);
  const v0 = b.voltage;
  for (let i = 0; i < 4000; i++) b.step(25, 1 / 4000);
  const vLoad = b.voltage;
  assert.ok(v0 - vLoad > 0.5 && v0 - vLoad < 1.2, `sag ${v0 - vLoad}`);
  for (let i = 0; i < 40 * 100; i++) b.step(0, 1 / 100);
  assert.ok(b.voltage > vLoad + 0.5, 'recupera');
});
