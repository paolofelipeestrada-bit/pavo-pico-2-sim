import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDump, applyDump } from '../src/sim/bfdump.js';
import { defaultFcConfig, bfDefaultFcConfig, stickToThrottle, activeModes, STOCK_DUMP } from '../src/sim/fc.js';
import { Simulator } from '../src/sim/simulator.js';
import { defaultConfig } from '../src/sim/params.js';

test('dump de fábrica: perfil "DJI O4" e rates 1 ativos', () => {
  const c = defaultFcConfig();
  assert.equal(c.pidProfileName, 'DJI O4');
  assert.deepEqual(c.pid.roll, [56, 70, 50, 67, 50]);
  assert.deepEqual(c.pid.pitch, [67, 84, 68, 80, 68]);
  assert.deepEqual(c.pid.yaw, [56, 70, 0, 67, 0]);
  assert.equal(c.motorIdle, 0.115);
  assert.equal(c.gyroLpfHz, 0);
  assert.equal(c.gyroLpf2Hz, 500);
  assert.equal(c.dtermLpfHz, 75);
  assert.equal(c.dtermLpfDynMaxHz, 150);
  assert.ok(Math.abs(c.tpaBreakpoint - 0.3) < 1e-9);
  assert.equal(c.throttleLimitType, 'SCALE');
  assert.equal(c.throttleLimitPercent, 60);
  assert.equal(c.vbatWarning, 3.5);
  assert.equal(c.vbatCritical, 3.4);
  assert.equal(c.airmodeStartThrottle, 0.25);
  assert.equal(c.smallAngleDeg, 180);
  assert.equal(c.rates.roll.center, 70);
  assert.equal(c.rates.roll.max, 670);
});

test('perfil O4 Pro e rates 2 (sem limite)', () => {
  const c = applyDump(bfDefaultFcConfig(), STOCK_DUMP, 1, 1);
  assert.equal(c.pidProfileName, 'O4 Pro');
  assert.deepEqual(c.pid.pitch, [79, 100, 77, 80, 77]);
  assert.equal(c.throttleLimitType, 'OFF');
  assert.equal(stickToThrottle(c, 1), 1);
});

test('limite de throttle SCALE 60%', () => {
  const c = defaultFcConfig();
  assert.ok(Math.abs(stickToThrottle(c, 1) - 0.6) < 1e-9);
  assert.ok(Math.abs(stickToThrottle(c, 0.5) - 0.3) < 1e-9);
});

test('modos AUX do dump: ARM AUX4 alto, ANGLE AUX1 baixo, HORIZON AUX1 meio, turtle AUX2 baixo', () => {
  const c = defaultFcConfig();
  const m = (aux) => [...activeModes(c, aux)].sort();
  assert.deepEqual(m([1000, 2000, 1500, 2000]), ['ANGLE', 'ARM']);
  assert.deepEqual(m([1500, 2000, 1500, 1000]), ['HORIZON']);
  assert.deepEqual(m([2000, 1000, 1000, 1000]), ['FLIPOVER']);
});

test('diff mínimo também é lido', () => {
  const d = parseDump('# Betaflight / X 4.5.1\nfeature -AIRMODE\nprofile 0\nset p_roll = 33\nrateprofile 0\nset rates_type = BETAFLIGHT\nset roll_rc_rate = 120\nset roll_srate = 75\n');
  const c = applyDump(bfDefaultFcConfig(), d);
  assert.equal(c.pid.roll[0], 33);
  assert.equal(c.airmode, false);
  assert.equal(c.rates.type, 'betaflight');
  assert.equal(c.rates.bf.roll.rc, 1.2);
});

test('airmode só ativa depois de passar de 25% de throttle', () => {
  const sim = new Simulator(defaultConfig(), defaultFcConfig());
  sim.quad.pos = [0, 5, 0];
  sim.fc.tryArm({ throttle: 0 }, sim.quad);
  for (let i = 0; i < 2000; i++) { sim.rc = { roll: 0, pitch: 0, yaw: 0, throttle: 0.2 }; sim.stepOnce(); }
  assert.equal(sim.fc.airmodeActive, false);
  for (let i = 0; i < 2000; i++) { sim.rc = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 }; sim.stepOnce(); }
  assert.equal(sim.fc.airmodeActive, true);
});

test('turtle mode desvira o drone em menos de 1 s', () => {
  const sim = new Simulator(defaultConfig(), defaultFcConfig());
  sim.quad.pos = [5, 0.045, 5];
  sim.quad.q = [0, 0, 0, 1]; // de cabeça para baixo
  for (let i = 0; i < 4000; i++) { sim.rc = { roll: 0, pitch: 0, yaw: 0, throttle: 0 }; sim.stepOnce(); }
  assert.ok(sim.fc.tryArm({ throttle: 0 }, sim.quad, true));
  let t = -1;
  for (let i = 0; i < 4000; i++) {
    sim.rc = { roll: 1, pitch: 0, yaw: 0, throttle: 0 };
    sim.stepOnce();
    const q = sim.quad.q;
    if (1 - 2 * (q[1] ** 2 + q[3] ** 2) > 0.9) { t = i / 4000; break; }
  }
  assert.ok(t > 0 && t < 1, `t ${t}`);
});
