// Orquestra física + controladora em passo fixo (4 kHz, igual ao loop PID do F4 AIO).

import { Quad } from './quad.js';
import { FlightController, defaultFcConfig } from './fc.js';
import { buildWorld, updateBroadphase } from './world.js';
import { defaultConfig } from './params.js';
import { makeRng } from './math.js';

export const SIM_HZ = 4000;

export class Simulator {
  constructor(config = defaultConfig(), fcConfig = defaultFcConfig(), world = buildWorld()) {
    this.dt = 1 / SIM_HZ;
    this.world = world;
    this.config = config;
    this.rng = makeRng(99);
    this.quad = new Quad(config, world, 7);
    this.fc = new FlightController(fcConfig, this.dt, this.rng);
    this.fc.setupMixer(this.quad.motorPos, this.quad.spins);
    this.rc = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };
    this.time = 0;
    this.flightTime = 0;
    this.maxSpeed = 0;
    this.history = []; // poses para simular latência de vídeo
    this.spawn = { pos: [0, 0.08, 0], yaw: 0 };
    updateBroadphase(world, this.quad.pos);
  }

  reconfigure(config) {
    this.config = config;
    this.quad.configure(config);
    this.fc.setupMixer(this.quad.motorPos, this.quad.spins);
    this.reset();
  }

  reset() {
    this.quad.reset(this.spawn.pos, this.spawn.yaw);
    this.fc.reset();
    this.time = 0;
    this.flightTime = 0;
    this.maxSpeed = 0;
    this.history.length = 0;
    updateBroadphase(this.world, this.quad.pos);
  }

  // avança `seconds` de tempo real
  advance(seconds) {
    const n = Math.min(Math.round(seconds / this.dt), SIM_HZ / 10);
    updateBroadphase(this.world, this.quad.pos);
    for (let i = 0; i < n; i++) this.stepOnce();
    this.recordPose();
    return n;
  }

  stepOnce() {
    const duties = this.fc.update(this.rc, this.quad);
    this.quad.step(duties, this.dt);
    this.time += this.dt;
    if (this.fc.armed && this.fc.throttle > 0.02) this.flightTime += this.dt;
    const sp = this.quad.speed;
    if (sp > this.maxSpeed) this.maxSpeed = sp;
  }

  recordPose() {
    const q = this.quad;
    this.history.push({ t: this.time, pos: [...q.pos], q: [...q.q] });
    while (this.history.length > 2 && this.time - this.history[0].t > 0.5) this.history.shift();
  }

  // pose com atraso (latência do link de vídeo O4)
  delayedPose(latency) {
    const target = this.time - latency;
    const h = this.history;
    for (let i = h.length - 1; i >= 0; i--) if (h[i].t <= target) return h[i];
    return h[0] || { pos: this.quad.pos, q: this.quad.q };
  }
}
