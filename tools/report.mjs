// Relatório de validação: compara o modelo com os números publicados.
import { Simulator } from '../src/sim/simulator.js';
import { defaultConfig, buildMassModel, GRAVITY, VERSIONS, BATTERIES } from '../src/sim/params.js';
import { defaultFcConfig } from '../src/sim/fc.js';

function newSim(over = {}) {
  const cfg = { ...defaultConfig(), ...over };
  const sim = new Simulator(cfg, defaultFcConfig());
  sim.quad.pos = [0, 5, 0];
  sim.fc.mode = 'angle';
  sim.fc.armed = true;
  return sim;
}

// controlador de altitude simples para achar o throttle de pairado
function hover(sim, seconds, onSecond) {
  let thr = 0.3, integ = 0;
  const z0 = sim.quad.pos[1];
  for (let s = 0; s < seconds * 50; s++) {
    const e = z0 - sim.quad.pos[1];
    integ += e * 0.02;
    thr = Math.min(1, Math.max(0, 0.3 + 0.25 * e - 0.15 * sim.quad.vel[1] + 0.1 * integ));
    sim.rc = { roll: 0, pitch: 0, yaw: 0, throttle: thr };
    for (let i = 0; i < 80; i++) sim.stepOnce();
    if (onSecond && s % 50 === 0) if (onSecond(s / 50, thr) === false) return thr;
  }
  return thr;
}

const out = [];
for (const v of Object.keys(VERSIONS)) {
  const mm = buildMassModel(v, 'lava2_580');
  out.push(`${VERSIONS[v].label}: AUW ${(mm.mass * 1000).toFixed(1)} g, I = [${mm.inertia.map((x) => x.toExponential(2)).join(', ')}] kg·m²`);
}

// 1) Empuxo estático máximo
{
  const sim = newSim();
  sim.quad.pos = [0, 50, 0];
  for (let i = 0; i < 4000 * 0.6; i++) { sim.quad.vel = [0, 0, 0]; sim.quad.w = [0, 0, 0]; sim.quad.q = [1, 0, 0, 0]; sim.quad.step([1, 1, 1, 1], sim.dt); }
  const T = sim.quad.thrustTotal;
  const m = sim.quad.mass;
  out.push(`Empuxo estático máx: ${(T / GRAVITY * 1000).toFixed(0)} g total (${(T / GRAVITY * 250).toFixed(1)} g/motor), T/W com bateria ${(T / (m * GRAVITY)).toFixed(2)}:1, T/W peso seco ${(T / (0.0537 * GRAVITY)).toFixed(2)}:1`);
  out.push(`  RPM ${sim.quad.rotors[0].rpm.toFixed(0)}, corrente total ${sim.quad.busCurrent.toFixed(1)} A, tensão ${sim.quad.battery.voltage.toFixed(2)} V`);
}

// 2) Pairado e autonomia (até 3,4 V/célula em repouso ~ como a BetaFPV mede)
for (const b of ['lava2_580', 'lava2_680']) {
  const sim = newSim({ battery: b });
  let t = 0, info = '';
  hover(sim, 1200, (sec, thr) => {
    t = sec;
    if (sec === 10) info = `stick ${(thr * 100).toFixed(1)}% (motor ${(sim.fc.throttle * 100).toFixed(1)}%), ${sim.quad.busCurrent.toFixed(2)} A, ${sim.quad.battery.voltage.toFixed(2)} V, ${sim.quad.rotors[0].rpm.toFixed(0)} rpm`;
    if (sim.quad.battery.cellVoltage < 3.4) return false;
  });
  out.push(`Hover ${BATTERIES[b].label}: ${info}; autonomia até 3,4 V/cél (sob carga): ${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}, consumido ${sim.quad.battery.mAhUsed.toFixed(0)} mAh`);
}

// 3) Velocidade máxima em voo nivelado (ângulo de pitch ajustado para manter altitude)
{
  const sim = newSim();
  sim.quad.pos = [0, 30, 0];
  sim.fc.mode = 'acro';
  // atitude fixa forçada: varre ângulos, throttle 100%, mede vel. horizontal terminal com altitude estável
  let best = 0, bestAng = 0;
  for (let ang = 30; ang <= 80; ang += 2.5) {
    const s2 = newSim();
    s2.quad.pos = [0, 100, 0];
    const a = ang * Math.PI / 180;
    let vy = 0;
    for (let i = 0; i < 4000 * 8; i++) {
      s2.quad.q = [Math.cos(a / 2), -Math.sin(a / 2), 0, 0]; // nariz para baixo
      s2.quad.w = [0, 0, 0];
      s2.quad.step([1, 1, 1, 1], s2.dt);
    }
    vy = s2.quad.vel[1];
    const vh = Math.hypot(s2.quad.vel[0], s2.quad.vel[2]);
    if (Math.abs(vy) < 1.5 && vh > best) { best = vh; bestAng = ang; }
  }
  out.push(`Velocidade máxima nivelada (bateria cheia): ${(best * 3.6).toFixed(0)} km/h com ${bestAng}° de inclinação`);
}

// 4) Resposta de rate (roll 500°/s em acro)
{
  const sim = newSim();
  sim.fc.mode = 'acro';
  const thr = 0.35;
  for (let i = 0; i < 4000; i++) { sim.rc = { roll: 0, pitch: 0, yaw: 0, throttle: thr }; sim.stepOnce(); }
  let t90 = -1, maxRate = 0, osc = 0, prev = 0;
  const target = 500;
  const stick = 0.8; // aprox
  for (let i = 0; i < 4000 * 0.4; i++) {
    sim.rc = { roll: stick, pitch: 0, yaw: 0, throttle: thr };
    sim.stepOnce();
    const r = sim.fc.gyro[0];
    if (t90 < 0 && sim.fc.setpoint[0] > 300 && r > 0.9 * sim.fc.setpoint[0]) t90 = i / 4000;
    if (r > maxRate) maxRate = r;
    if (i > 800) { const e = r - sim.fc.setpoint[0]; osc += e * e; prev++; }
  }
  out.push(`Roll em acro: setpoint ${sim.fc.setpoint[0].toFixed(0)}°/s, 90% em ${(t90 * 1000).toFixed(0)} ms, pico ${maxRate.toFixed(0)}°/s, erro RMS após 200 ms ${Math.sqrt(osc / prev).toFixed(1)}°/s`);
}

// 5) Efeito do limite de throttle do rate profile 1 (SCALE 60%)
{
  const lim = sim => { sim.quad.pos = [0, 50, 0]; sim.fc.tryArm({ throttle: 0 }, sim.quad);
    for (let i = 0; i < 4000; i++) { sim.rc = { roll: 0, pitch: 0, yaw: 0, throttle: 1 }; sim.quad.vel = [0, 0, 0]; sim.quad.w = [0, 0, 0]; sim.quad.q = [1, 0, 0, 0]; sim.stepOnce(); }
    return sim.quad.thrustTotal / (sim.quad.mass * GRAVITY); };
  const a = lim(newSim());
  const fc2 = defaultFcConfig(); fc2.throttleLimitType = 'OFF';
  const s2 = new Simulator(defaultConfig(), fc2);
  const b = lim(s2);
  out.push(`Empuxo/peso com stick no máximo: rates 1 (throttle SCALE 60%) ${a.toFixed(2)}:1, sem limite ${b.toFixed(2)}:1`);
}

console.log(out.join('\n'));
