// Pequena biblioteca de vetores/quaternions sem alocação desnecessária.
// Convenção de eixos (igual ao Three.js):
//   Mundo:  +X leste, +Y para cima, +Z sul.
//   Corpo:  +X direita, +Y para cima (direção do empuxo), +Z para trás (frente = -Z).
// Quaternion: [w, x, y, z], rotaciona do corpo para o mundo.

export const v3 = (x = 0, y = 0, z = 0) => [x, y, z];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a) => {
  const l = len(a);
  return l > 1e-12 ? scale(a, 1 / l) : [0, 0, 0];
};

export const qIdentity = () => [1, 0, 0, 0];
export function qMul(a, b) {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ];
}
export function qNormalize(q) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  q[0] /= l; q[1] /= l; q[2] /= l; q[3] /= l;
  return q;
}
export function qFromAxisAngle(axis, ang) {
  const s = Math.sin(ang / 2);
  const n = norm(axis);
  return [Math.cos(ang / 2), n[0] * s, n[1] * s, n[2] * s];
}
// Rotaciona vetor v (corpo) para o mundo.
export function qRotate(q, v) {
  const [w, x, y, z] = q;
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + (y * tz - z * ty),
    v[1] + w * ty + (z * tx - x * tz),
    v[2] + w * tz + (x * ty - y * tx),
  ];
}
// Rotaciona vetor do mundo para o corpo (inverso).
export function qRotateInv(q, v) {
  return qRotate([q[0], -q[1], -q[2], -q[3]], v);
}
// Integra orientação com velocidade angular no corpo (rad/s).
export function qIntegrate(q, w, dt) {
  const ang = Math.hypot(w[0], w[1], w[2]) * dt;
  if (ang < 1e-12) return q;
  const dq = qFromAxisAngle(w, ang);
  const r = qMul(q, dq);
  return qNormalize(r);
}

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const DEG = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

// Gaussiana (Box-Muller) com gerador opcional determinístico.
export function makeRng(seed = 12345) {
  let s = seed >>> 0;
  const rand = () => {
    // xorshift32
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
  let spare = null;
  const gauss = () => {
    if (spare !== null) { const t = spare; spare = null; return t; }
    let u = 0, v = 0;
    while (u === 0) u = rand();
    v = rand();
    const m = Math.sqrt(-2 * Math.log(u));
    spare = m * Math.sin(2 * Math.PI * v);
    return m * Math.cos(2 * Math.PI * v);
  };
  return { rand, gauss };
}

// Filtro passa-baixa PT1 (como no Betaflight).
export class PT1 {
  constructor(cutoffHz, dt) { this.state = 0; this.setCutoff(cutoffHz, dt); }
  setCutoff(cutoffHz, dt) {
    const rc = 1 / (2 * Math.PI * cutoffHz);
    this.k = dt / (rc + dt);
  }
  apply(x) { this.state += this.k * (x - this.state); return this.state; }
  reset(x = 0) { this.state = x; }
}
