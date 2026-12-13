// Parâmetros físicos do BetaFPV Pavo Pico II + LAVA II 2S + DJI O4.
// Todas as unidades em SI (kg, m, s, N, V, A, Ω). Fontes e derivação em docs/FISICA.md.

export const GRAVITY = 9.80665;
export const AIR_DENSITY = 1.225; // kg/m³ ao nível do mar, 15 °C

// ---------------------------------------------------------------- Versões
// Peso seco (sem bateria) publicado pela BetaFPV.
// A massa da unidade de vídeo é deduzida da diferença entre versões.
export const VERSIONS = {
  o4: {
    label: 'Pavo Pico II O4 (O4 Air Unit)',
    dryMass: 0.0537,
    vtxMass: 0.00895, // 8,2 g unidade + 0,75 g antena (DJI)
    vtxPowerW: 4.0,
    fovDeg: 117.6, // O4 Air Unit (sensor 1/2")
    camTiltDeg: 20,
  },
  o4wide: {
    label: 'Pavo Pico II O4 Wide',
    dryMass: 0.0590,
    vtxMass: 0.01425,
    vtxPowerW: 4.2,
    fovDeg: 159,
    camTiltDeg: 20,
  },
  o4pro: {
    label: 'Pavo Pico II O4 Pro',
    dryMass: 0.0699, // derivado da relação empuxo/peso 4,88:1 da BetaFPV
    vtxMass: 0.02515,
    vtxPowerW: 7.5,
    fovDeg: 155,
    camTiltDeg: 20,
  },
};

// ---------------------------------------------------------------- Baterias
// OCV de célula LiHV (4,35 V cheia) em repouso vs. estado de carga.
export const LIHV_OCV = [
  [0.00, 3.30], [0.03, 3.45], [0.06, 3.56], [0.10, 3.63], [0.20, 3.71],
  [0.30, 3.76], [0.40, 3.80], [0.50, 3.85], [0.60, 3.91], [0.70, 3.98],
  [0.80, 4.07], [0.90, 4.18], [0.95, 4.25], [1.00, 4.35],
];
export const LIPO_OCV = LIHV_OCV.map(([s, v]) => [s, v * (4.20 / 4.35) + (s < 0.05 ? 0.02 : 0)]);

export const BATTERIES = {
  lava2_580: {
    label: 'LAVA II 2S 580mAh 95C LiHV',
    cells: 2,
    capacityAh: 0.580,
    mass: 0.0292,
    dims: [0.0160, 0.0127, 0.0620], // largura (x), altura (y), comprimento (z)
    r0: 0.026, // Ω resistência ôhmica do pack (células + fios 18AWG + XT30)
    r1: 0.012, // Ω polarização
    tau1: 12, // s constante de tempo da polarização
    ocv: LIHV_OCV,
  },
  lava2_680: {
    label: 'LAVA II 2S 680mAh 95C LiHV',
    cells: 2,
    capacityAh: 0.680,
    mass: 0.0335,
    dims: [0.0160, 0.0127, 0.0700],
    r0: 0.024,
    r1: 0.011,
    tau1: 12,
    ocv: LIHV_OCV,
  },
  lava_550: {
    label: 'LAVA 2S 550mAh 75C LiPo (geração anterior)',
    cells: 2,
    capacityAh: 0.550,
    mass: 0.0281,
    dims: [0.0160, 0.0127, 0.0600],
    r0: 0.034,
    r1: 0.015,
    tau1: 12,
    ocv: LIPO_OCV,
  },
};

// ---------------------------------------------------------------- Motor / hélice / ESC
export const MOTOR = {
  kv: 14000, // rpm/V  (LAVA 1102 14000KV)
  resistance: 0.26, // Ω fase-fase equivalente
  noLoadCurrent: 0.30, // A
  rotorInertia: 9.0e-8, // kg·m²  sino 1102 + hélice GF 45mm 3 pás
  escCurrentLimit: 20, // A (AIO F4 20A)
  escEfficiency: 0.95,
};

export const PROP = {
  diameter: 0.045, // m (GF 45mm 3 pás)
  // Coeficientes estáticos calibrados (ver tools/calibrate.mjs):
  //   T = kT ω²  ,  Q = kQ ω²   (ω em rad/s)
  // Alvos: 90 g de empuxo estático por motor com 7,8 V no ESC e
  // ~6 W elétricos por motor em pairado (bate com 7:40 de hover da BetaFPV).
  kT: 1.123e-8,
  kQ: 5.586e-11,
  // Razão de avanço em que o empuxo zera (fluxo axial)
  J0thrust: 0.80,
  J0torque: 1.15,
  ductRadius: 0.0245,
};

// ---------------------------------------------------------------- Aerodinâmica do corpo
export const AERO = {
  // Área de arrasto equivalente Cd·A por eixo do corpo (m²)
  cdaX: 4.2e-3, // lateral
  cdaY: 1.10e-2, // vertical (dutos vistos de cima)
  cdaZ: 3.9e-3, // frontal
  rotorDrag: 5.0e-7, // N/(rad/s · m/s) arrasto "H-force" dos rotores no plano
  angularDamping: 2.0e-6, // N·m/(rad/s)
  vrsThrustLoss: 0.28, // perda máxima de empuxo no anel de vórtice
  vrsTurbulence: 0.22, // desvio padrão relativo de empuxo no anel de vórtice
};

// ---------------------------------------------------------------- Geometria
export const GEOMETRY = {
  wheelbase: 0.080, // m (distância diagonal motor-motor)
  // Ordem Betaflight QuadX: 1 traseiro-dir, 2 dianteiro-dir, 3 traseiro-esq, 4 dianteiro-esq
  motorOrder: ['RR', 'FR', 'RL', 'FL'],
  propsOut: false, // dump de fábrica: yaw_motors_reversed = OFF → "props in" padrão do BF
};

export function motorPositions(wheelbase = GEOMETRY.wheelbase) {
  const a = wheelbase / 2 / Math.SQRT2;
  return [
    [+a, 0, +a], // 1 RR
    [+a, 0, -a], // 2 FR
    [-a, 0, +a], // 3 RL
    [-a, 0, -a], // 4 FL
  ];
}

// Sentido de rotação: +1 = anti-horário visto de cima (ω ao longo de +Y).
export function motorSpin(propsOut = GEOMETRY.propsOut) {
  // Betaflight padrão (props in): 1 CW, 2 CCW, 3 CCW, 4 CW
  const propsIn = [-1, +1, +1, -1];
  return propsOut ? propsIn.map((s) => -s) : propsIn;
}

// ---------------------------------------------------------------- Massa e inércia
// Modelo de componentes; cada item: massa (kg), posição (m), e opcionalmente
// inércia própria de caixa (dims) ou anel (ringR).
export function buildMassModel(versionKey = 'o4', batteryKey = 'lava2_580') {
  const ver = VERSIONS[versionKey];
  const bat = BATTERIES[batteryKey];
  const mp = motorPositions();
  const parts = [];
  const motorMass = 0.0039 + 0.00055; // motor 1102 + hélice
  for (const p of mp) parts.push({ m: motorMass, p: [p[0], 0.002, p[2]] });
  // Dutos/frame: 4 anéis em volta dos motores + placa central
  for (const p of mp) parts.push({ m: 0.0028, p: [p[0], 0.0, p[2]], ringR: 0.025 });
  parts.push({ m: 0.0028, p: [0, 0.002, 0], dims: [0.03, 0.003, 0.03] });
  parts.push({ m: 0.0034, p: [0, 0.006, 0], dims: [0.026, 0.004, 0.026] }); // AIO F4
  parts.push({ m: ver.vtxMass, p: [0, 0.016, -0.004], dims: [0.022, 0.014, 0.028] });
  const known = parts.reduce((s, x) => s + x.m, 0);
  const rest = Math.max(0, ver.dryMass - known);
  parts.push({ m: rest, p: [0, 0.008, 0], dims: [0.03, 0.01, 0.03] }); // fios, RX, parafusos
  parts.push({ m: bat.mass, p: [0, -0.0105, 0.002], dims: bat.dims });

  const mass = parts.reduce((s, x) => s + x.m, 0);
  const cg = [0, 0, 0];
  for (const x of parts) for (let i = 0; i < 3; i++) cg[i] += (x.m * x.p[i]) / mass;

  const I = [0, 0, 0];
  for (const x of parts) {
    const r = [x.p[0] - cg[0], x.p[1] - cg[1], x.p[2] - cg[2]];
    // Steiner
    I[0] += x.m * (r[1] * r[1] + r[2] * r[2]);
    I[1] += x.m * (r[0] * r[0] + r[2] * r[2]);
    I[2] += x.m * (r[0] * r[0] + r[1] * r[1]);
    if (x.dims) {
      const [a, b, c] = x.dims;
      I[0] += (x.m / 12) * (b * b + c * c);
      I[1] += (x.m / 12) * (a * a + c * c);
      I[2] += (x.m / 12) * (a * a + b * b);
    }
    if (x.ringR) {
      const R2 = x.ringR * x.ringR;
      I[0] += x.m * R2 / 2;
      I[1] += x.m * R2;
      I[2] += x.m * R2 / 2;
    }
  }
  return { mass, cg, inertia: I, parts };
}

export function defaultConfig() {
  return {
    version: 'o4',
    battery: 'lava2_580',
    batteryStartSoc: 1.0,
    propsOut: GEOMETRY.propsOut,
    windSpeed: 0, // m/s
    windDir: 0, // graus (de onde vem)
    gustiness: 0.3,
  };
}
