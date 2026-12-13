// Calibra kT e kQ da hélice GF 45mm 3 pás (dutada) a partir de dois alvos:
//   1) empuxo estático máximo por motor com a tensão de carga no ESC;
//   2) potência elétrica por motor em pairado (casada com a autonomia oficial).
// Uso: node tools/calibrate.mjs [potência_hover_W=6] [empuxo_max_g=90] [V_carga=7.8]
import { MOTOR } from '../src/sim/params.js';
import { buildMassModel, GRAVITY } from '../src/sim/params.js';

const Ph_target = +process.argv[2] || 6.0;
const Tmax = (+process.argv[3] || 90) / 1000 * GRAVITY;
const Vfull = +process.argv[4] || 7.8;
const Ke = 60 / (2 * Math.PI * MOTOR.kv), R = MOTOR.resistance, I0 = MOTOR.noLoadCurrent;
const Th = buildMassModel('o4', 'lava2_580').mass * GRAVITY / 4;

function wss(kQ, V) {
  let lo = 0, hi = V / Ke;
  for (let i = 0; i < 100; i++) {
    const w = (lo + hi) / 2;
    if (Ke * (V - Ke * w) / R > kQ * w * w + Ke * I0) lo = w; else hi = w;
  }
  return lo;
}
const solveKT = (kQ) => Tmax / wss(kQ, Vfull) ** 2;
function Ph(kQ) {
  const kT = solveKT(kQ), wh = Math.sqrt(Th / kT), I = kQ * wh * wh / Ke + I0;
  return (I * R + Ke * wh) * I;
}
let lo = 1e-12, hi = 1e-9;
for (let i = 0; i < 200; i++) { const m = Math.sqrt(lo * hi); if (Ph(m) < Ph_target) lo = m; else hi = m; }
const kQ = lo, kT = solveKT(kQ), wmax = wss(kQ, Vfull), wh = Math.sqrt(Th / kT);
const D = 0.045, rho = 1.225;
console.log({
  kT, kQ,
  CT: kT * 4 * Math.PI ** 2 / (rho * D ** 4),
  CP: kQ * 8 * Math.PI ** 3 / (rho * D ** 5),
  rpmMax: wmax * 30 / Math.PI, rpmHover: wh * 30 / Math.PI,
  correnteMaxPorMotor: kQ * wmax * wmax / Ke + I0,
  correnteHoverPorMotor: kQ * wh * wh / Ke + I0,
});
