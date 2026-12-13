import * as THREE from 'three';
import { Simulator } from '../sim/simulator.js';
import { buildWorld, updateBroadphase } from '../sim/world.js';
import { VERSIONS } from '../sim/params.js';
import { buildScene, buildDroneModel } from './scene.js';
import { FpvCamera } from './fpvcamera.js';
import { Input } from './input.js';
import { SettingsPanel } from './ui.js';
import { loadSettings } from './settings.js';

const canvas = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const world = buildWorld();
const { scene, sun } = buildScene(world, renderer);

const app = {
  settings: loadSettings(),
  input: new Input(),
  lastRc: null,
  view: 'fpv',
  graph: false,
};
app.sim = new Simulator(structuredClone(app.settings.config), app.settings.fc, world);
const sim = app.sim;
let drone = buildDroneModel(sim.quad);
scene.add(drone);
const fpv = new FpvCamera(renderer);
const extCam = new THREE.PerspectiveCamera(70, 16 / 9, 0.01, 500);

app.applyPhysics = () => {
  sim.fc.cfg = app.settings.fc;
  sim.reconfigure(structuredClone(app.settings.config));
  scene.remove(drone);
  drone = buildDroneModel(sim.quad);
  scene.add(drone);
  armLatch = true;
};
app.applyLive = () => {
  sim.fc.cfg = app.settings.fc;
  Object.assign(sim.quad.config, { windSpeed: app.settings.config.windSpeed, windDir: app.settings.config.windDir, gustiness: app.settings.config.gustiness });
  // filtros dependem de dt: recria preservando estado de armado
  const armed = sim.fc.armed, mode = sim.fc.mode;
  if (!armed) { sim.fc.reset(); sim.fc.mode = mode; }
};

const panel = new SettingsPanel(app);

// ------------------------------------------------------------ layout 16:9 (Goggles N3)
let vw = 0, vh = 0;
function resize() {
  const W = window.innerWidth, H = window.innerHeight;
  const ar = 16 / 9;
  if (W / H > ar) { vh = H; vw = Math.round(H * ar); } else { vw = W; vh = Math.round(W / ar); }
  renderer.setSize(vw, vh);
  const osd = document.getElementById('osd');
  osd.style.left = `${(W - vw) / 2}px`; osd.style.top = `${(H - vh) / 2}px`;
  osd.style.width = `${vw}px`; osd.style.height = `${vh}px`;
}
window.addEventListener('resize', resize);
resize();

// ------------------------------------------------------------ teclas globais
let armLatch = true; // exige a chave de ARM desligada antes de armar
let kbMode = 'acro';
window.addEventListener('keydown', (e) => {
  if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.code === 'KeyR') reset();
  if (e.code === 'KeyC') cycleView();
  if (e.code === 'KeyT') toggleGraph();
  if (e.code === 'KeyG') app.input.useKeyboard = false;
  if (e.code === 'Digit1') kbMode = 'acro';
  if (e.code === 'Digit2') kbMode = 'horizon';
  if (e.code === 'Digit3') kbMode = 'angle';
  if (e.code === 'Escape') panel.toggle(false);
});
document.getElementById('btn-reset').onclick = () => reset();
document.getElementById('btn-view').onclick = () => cycleView();
document.getElementById('btn-graph').onclick = () => toggleGraph();
document.getElementById('btn-panel').onclick = () => panel.toggle();
window.addEventListener('gamepadconnected', () => { app.input.useKeyboard = false; });

function reset() {
  sim.reset();
  armLatch = true;
  app.input.kbArm = false;
  app.input.kbThrottle = 0;
}
function cycleView() { app.view = app.view === 'fpv' ? 'chase' : app.view === 'chase' ? 'los' : 'fpv'; }
function toggleGraph() { app.graph = !app.graph; document.getElementById('graph').style.display = app.graph ? 'block' : 'none'; }

// ------------------------------------------------------------ OSD
const $ = (id) => document.getElementById(id);
const fmtTime = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
let warnBlink = 0;
function updateOsd(rc) {
  const q = sim.quad, b = q.battery, fc = sim.fc;
  const cell = b.cellVoltage;
  const vStr = app.settings.cam.cellAvg ? `${cell.toFixed(2)}V` : `${b.voltage.toFixed(2)}V`;
  const vCls = cell < 3.3 ? 'bad' : cell < 3.5 ? 'warn' : '';
  $('o-tl').innerHTML = `<span class="${vCls}">▮ ${vStr}</span>  ${q.busCurrent.toFixed(1)}A\n${b.mAhUsed.toFixed(0)}mAh`;
  $('o-tr').innerHTML = `${fmtTime(sim.flightTime)}\n${fc.mode.toUpperCase()}`;
  const hs = Math.hypot(q.vel[0], q.vel[2]) * 3.6;
  $('o-bl').innerHTML = `THR ${Math.round(fc.throttle * 100)}%\n${hs.toFixed(0)} km/h`;
  const dist = Math.hypot(q.pos[0] - sim.spawn.pos[0], q.pos[2] - sim.spawn.pos[2]);
  $('o-br').innerHTML = `ALT ${q.pos[1].toFixed(1)}m\nDIST ${dist.toFixed(0)}m`;
  const vname = VERSIONS[app.settings.config.version].label.split('(')[0].replace('Pavo Pico II ', '');
  $('o-bc').innerHTML = `${vname} · ${app.settings.cam.latencyMs}ms · ${rc.source ? (rc.source === 'teclado' ? 'TECLADO' : 'RC') : ''}`;
  warnBlink = (warnBlink + 1) % 60;
  let msg = '';
  if (!fc.armed) {
    if (armLatch && rc.arm) msg = '<span class="warn">DESLIGUE A CHAVE DE ARM</span>';
    else if (fc.armBlock === 'THROTTLE') msg = '<span class="warn">THROTTLE ALTO — ABAIXE PARA ARMAR</span>';
    else msg = 'DISARMED';
  } else if (cell < 3.3) msg = warnBlink < 30 ? '<span class="bad">LAND NOW</span>' : '';
  else if (cell < 3.5 && fc.throttle < 0.6) msg = warnBlink < 30 ? '<span class="warn">LOW BATTERY</span>' : '';
  if (q.lastImpact > 6 && q.time - q.impactTime < 1.0) msg = `<span class="bad">IMPACTO ${(q.lastImpact * 3.6).toFixed(0)} km/h</span>`;
  $('center-msg').innerHTML = msg;
}

// ------------------------------------------------------------ blackbox
const gctx = $('graph').getContext('2d');
const gbuf = [];
function sampleGraph() {
  const fc = sim.fc;
  gbuf.push({ sp: [...fc.setpoint], g: [...fc.gyro], m: [...fc.duties] });
  while (gbuf.length > 240) gbuf.shift();
}
function drawGraph() {
  const W = 840, H = 400;
  gctx.clearRect(0, 0, W, H);
  gctx.font = '20px monospace';
  const rows = [['ROLL', 0], ['PITCH', 1], ['YAW', 2]];
  const rh = 100;
  rows.forEach(([name, k], r) => {
    const y0 = r * rh + rh / 2;
    let mx = 100;
    for (const s of gbuf) mx = Math.max(mx, Math.abs(s.sp[k]), Math.abs(s.g[k]));
    gctx.strokeStyle = '#333'; gctx.beginPath(); gctx.moveTo(0, y0); gctx.lineTo(W, y0); gctx.stroke();
    for (const [key, col] of [['sp', '#ffcc33'], ['g', '#33ddff']]) {
      gctx.strokeStyle = col; gctx.beginPath();
      gbuf.forEach((s, i) => { const x = (i / 240) * W, y = y0 - (s[key][k] / mx) * (rh / 2 - 4); i ? gctx.lineTo(x, y) : gctx.moveTo(x, y); });
      gctx.stroke();
    }
    gctx.fillStyle = '#ccc'; gctx.fillText(`${name} ±${mx.toFixed(0)}°/s`, 6, r * rh + 20);
  });
  const y0 = 3 * rh;
  ['#f55', '#5f5', '#59f', '#fd5'].forEach((col, m) => {
    gctx.strokeStyle = col; gctx.beginPath();
    gbuf.forEach((s, i) => { const x = (i / 240) * W, y = y0 + rh - s.m[m] * (rh - 6); i ? gctx.lineTo(x, y) : gctx.moveTo(x, y); });
    gctx.stroke();
  });
  gctx.fillStyle = '#ccc'; gctx.fillText('MOTORES 1-4   amarelo=setpoint  azul=giro', 6, y0 + 20);
}

// ------------------------------------------------------------ loop
const tmpQ = new THREE.Quaternion();
const tiltQ = new THREE.Quaternion();
const camPos = new THREE.Vector3();
const chasePos = new THREE.Vector3(0, 1, 3);
let last = performance.now();
let panelTick = 0;
let graphTick = 0;

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  // ---- entrada
  const rc = app.input.read(dt);
  app.lastRc = rc;
  sim.rc = { roll: rc.roll, pitch: rc.pitch, yaw: rc.yaw, throttle: rc.throttle };
  sim.fc.mode = rc.mode ?? kbMode;
  if (!rc.arm) armLatch = false;
  if (rc.arm && !armLatch && !sim.fc.armed) {
    if (!sim.fc.tryArm(rc, sim.quad)) armLatch = true; // como no BF: desligar e ligar a chave de novo
  }
  if (!rc.arm && sim.fc.armed) sim.fc.disarm();

  // ---- física (4 kHz)
  updateBroadphase(world, sim.quad.pos);
  const steps = Math.round(dt * 4000);
  for (let i = 0; i < steps; i++) {
    sim.stepOnce();
    if (app.graph && (graphTick = (graphTick + 1) % 16) === 0) sampleGraph();
  }
  sim.recordPose();

  // ---- render
  const cam = app.settings.cam;
  const ver = VERSIONS[app.settings.config.version];
  const pose = sim.delayedPose(cam.latencyMs / 1000);
  const qb = pose.q;
  tmpQ.set(qb[1], qb[2], qb[3], qb[0]);
  drone.position.set(...sim.quad.pos);
  drone.quaternion.set(sim.quad.q[1], sim.quad.q[2], sim.quad.q[3], sim.quad.q[0]);
  drone.userData.props.forEach((p, i) => { p.rotation.z += sim.quad.rotors[i].omega * dt * 0.02 * sim.quad.spins[i]; });

  sun.position.set(sim.quad.pos[0] + 30, 60, sim.quad.pos[2] + 20);
  sun.target.position.set(sim.quad.pos[0], 0, sim.quad.pos[2]);
  renderer.shadowMap.needsUpdate = true;

  if (app.view === 'fpv') {
    const tilt = ((cam.tiltDeg ?? ver.camTiltDeg) * Math.PI) / 180;
    tiltQ.setFromAxisAngle(new THREE.Vector3(1, 0, 0), tilt);
    const camQ = tmpQ.clone().multiply(tiltQ);
    const off = new THREE.Vector3(0, 0.02, -0.02).applyQuaternion(tmpQ);
    camPos.set(...pose.pos).add(off);
    fpv.lens = cam.lens;
    fpv.fovDeg = cam.fovDeg ?? ver.fovDeg;
    fpv.setQuality(cam.quality);
    fpv.render(scene, camPos, camQ, vw / vh, drone);
  } else {
    const p = new THREE.Vector3(...sim.quad.pos);
    if (app.view === 'chase') {
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(tmpQ);
      fwd.y = 0;
      if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
      fwd.normalize();
      const target = p.clone().addScaledVector(fwd, -0.9).add(new THREE.Vector3(0, 0.35, 0));
      chasePos.lerp(target, 1 - Math.exp(-dt * 6));
      extCam.position.copy(chasePos);
      extCam.fov = 75;
    } else {
      extCam.position.set(sim.spawn.pos[0] + 1.5, 1.7, sim.spawn.pos[2] + 3);
      const d = extCam.position.distanceTo(p);
      extCam.fov = Math.max(8, Math.min(70, (2 * Math.atan(1.2 / d) * 180) / Math.PI));
    }
    extCam.aspect = vw / vh;
    extCam.updateProjectionMatrix();
    extCam.lookAt(p);
    renderer.render(scene, extCam);
  }

  updateOsd(rc);
  if (app.graph) drawGraph();
  if (panel.open && panel.tab === 'controle' && (panelTick = (panelTick + 1) % 6) === 0) panel.updateLive();
  $('help-overlay').innerHTML = rc.source === 'teclado'
    ? 'Teclado: <kbd>Espaço</kbd> arma · <kbd>W/S</kbd> throttle · setas pitch/roll · <kbd>A/D</kbd> yaw · <kbd>1/2/3</kbd> modo · <kbd>G</kbd> usar controle'
    : `Controle: ${rc.source.slice(0, 40)}`;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
