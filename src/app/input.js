// Entrada: Gamepad API (DJI FPV Remote Controller 3 via USB-C aparece como joystick HID)
// + teclado como alternativa. Mapeamento e calibração salvos no localStorage.

const STORE = 'pavo-sim-input-v1';

export function defaultMapping() {
  // Palpite inicial (Modo 2). O assistente de calibração corrige tudo.
  return {
    gamepadId: '',
    roll: { axis: 0, invert: false, min: -1, center: 0, max: 1 },
    pitch: { axis: 1, invert: true, min: -1, center: 0, max: 1 },
    throttle: { axis: 2, invert: false, min: -1, center: 0, max: 1 },
    yaw: { axis: 3, invert: false, min: -1, center: 0, max: 1 },
    arm: { kind: 'button', index: 0, threshold: 0.5, invert: false },
    mode: { kind: 'none', index: 4 }, // eixo de 3 posições → acro/horizon/angle
    deadband: 0.01,
    throttleCentered: true, // RC3 vem com o throttle com mola central
  };
}

export class Input {
  constructor() {
    this.mapping = this.load();
    this.keys = new Set();
    this.kbThrottle = 0;
    this.kbArm = false;
    this.useKeyboard = false;
    this.lastRaw = null;
    window.addEventListener('keydown', (e) => {
      if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      this.keys.add(e.code);
      if (e.code === 'Space') { this.kbArm = !this.kbArm; this.useKeyboard = true; e.preventDefault(); }
      if (/^Arrow/.test(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
  }

  load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE));
      if (s) return { ...defaultMapping(), ...s };
    } catch { /* ignore */ }
    return defaultMapping();
  }

  save() { localStorage.setItem(STORE, JSON.stringify(this.mapping)); }

  gamepad() {
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    if (!pads.length) return null;
    return pads.find((p) => p.id === this.mapping.gamepadId) || pads.find((p) => p.axes.length >= 4) || pads[0];
  }

  rawState() {
    const gp = this.gamepad();
    if (!gp) return null;
    return { id: gp.id, axes: [...gp.axes], buttons: gp.buttons.map((b) => b.value) };
  }

  normAxis(raw, m) {
    let v = raw.axes[m.axis] ?? 0;
    // normaliza com min/center/max calibrados
    v = v >= m.center ? (v - m.center) / Math.max(1e-3, m.max - m.center) : (v - m.center) / Math.max(1e-3, m.center - m.min);
    v = Math.max(-1, Math.min(1, v));
    return m.invert ? -v : v;
  }

  // Retorna {roll,pitch,yaw,throttle,arm,mode,source}
  read(dt) {
    const raw = this.rawState();
    this.lastRaw = raw;
    const m = this.mapping;
    if (raw && !this.useKeyboard) {
      const db = (x) => (Math.abs(x) < m.deadband ? 0 : (x - Math.sign(x) * m.deadband) / (1 - m.deadband));
      const t = this.normAxis(raw, m.throttle); // -1..1
      let arm = false;
      if (m.arm.kind === 'button') arm = (raw.buttons[m.arm.index] ?? 0) > 0.5;
      else if (m.arm.kind === 'axis') arm = (raw.axes[m.arm.index] ?? -1) > m.arm.threshold;
      if (m.arm.invert) arm = !arm;
      let mode = null;
      if (m.mode.kind === 'axis') {
        let v = raw.axes[m.mode.index] ?? 0;
        if (m.mode.invert) v = -v;
        mode = v < -0.33 ? 'acro' : v > 0.33 ? 'angle' : 'horizon';
      } else if (m.mode.kind === 'button') {
        mode = (raw.buttons[m.mode.index] ?? 0) > 0.5 ? 'angle' : 'acro';
      }
      return {
        roll: db(this.normAxis(raw, m.roll)),
        pitch: db(this.normAxis(raw, m.pitch)),
        yaw: db(this.normAxis(raw, m.yaw)),
        throttle: Math.max(0, Math.min(1, (t + 1) / 2)),
        arm, mode, source: raw.id,
      };
    }
    // ---- teclado
    const k = this.keys;
    const ax = (neg, pos) => (k.has(pos) ? 1 : 0) - (k.has(neg) ? 1 : 0);
    const thrRate = 0.8;
    if (k.has('KeyW')) this.kbThrottle = Math.min(1, this.kbThrottle + thrRate * dt);
    if (k.has('KeyS')) this.kbThrottle = Math.max(0, this.kbThrottle - thrRate * dt);
    if (k.has('KeyX')) this.kbThrottle = 0;
    return {
      roll: ax('ArrowLeft', 'ArrowRight') * 0.6,
      pitch: ax('ArrowDown', 'ArrowUp') * 0.6,
      yaw: ax('KeyA', 'KeyD') * 0.6,
      throttle: this.kbThrottle,
      arm: this.kbArm,
      mode: null,
      source: 'teclado',
    };
  }
}

// ------------------------------------------------------------------ Assistente de calibração
// Passos: detectar cada eixo pelo maior deslocamento, depois extremos, centro e chaves.
export class CalibrationWizard {
  constructor(input, onUpdate) {
    this.input = input;
    this.onUpdate = onUpdate;
    this.steps = [
      { id: 'center', text: 'Solte os dois sticks (centro) e coloque o THROTTLE no meio se ele tiver mola. Clique "Próximo".' },
      { id: 'throttle', text: 'Leve o THROTTLE todo para CIMA e segure. Clique "Próximo".' },
      { id: 'yaw', text: 'Leve o YAW (stick esquerdo) todo para a DIREITA e segure. Clique "Próximo".' },
      { id: 'pitch', text: 'Leve o PITCH (stick direito) todo para FRENTE (cima) e segure. Clique "Próximo".' },
      { id: 'roll', text: 'Leve o ROLL (stick direito) todo para a DIREITA e segure. Clique "Próximo".' },
      { id: 'extents', text: 'Gire os dois sticks em círculos completos várias vezes (registrando extremos). Depois clique "Próximo".' },
      { id: 'arm', text: 'Coloque a chave/botão que você quer usar para ARMAR na posição ARMADO e segure. Clique "Próximo".' },
      { id: 'mode', text: 'Opcional: coloque a chave de MODO na posição ANGLE (estabilizado). Clique "Próximo" ou "Pular".' },
      { id: 'done', text: 'Pronto! Calibração salva.' },
    ];
    this.i = 0;
    this.base = null;
    this.ext = null;
    this.used = new Set();
    this.draft = JSON.parse(JSON.stringify(input.mapping));
  }

  get current() { return this.steps[this.i]; }

  tick() {
    const raw = this.input.rawState();
    if (raw && this.current.id === 'extents' && this.ext) {
      raw.axes.forEach((v, k) => {
        this.ext.min[k] = Math.min(this.ext.min[k] ?? v, v);
        this.ext.max[k] = Math.max(this.ext.max[k] ?? v, v);
      });
    }
    return raw;
  }

  bestAxis(raw, exclude) {
    let best = -1, bd = 0, sign = 1;
    raw.axes.forEach((v, k) => {
      if (exclude.has(k)) return;
      const d = v - (this.base.axes[k] ?? 0);
      if (Math.abs(d) > bd) { bd = Math.abs(d); best = k; sign = Math.sign(d); }
    });
    return bd > 0.3 ? { axis: best, sign } : null;
  }

  next(skip = false) {
    const raw = this.input.rawState();
    if (!raw) return 'Nenhum controle detectado. Ligue o DJI FPV Remote Controller 3 pelo cabo USB-C (de dados) e mexa um stick.';
    const d = this.draft;
    const id = this.current.id;
    if (id === 'center') {
      this.base = raw;
      d.gamepadId = raw.id;
    } else if (['throttle', 'yaw', 'pitch', 'roll'].includes(id)) {
      const r = this.bestAxis(raw, this.used);
      if (!r) return 'Não detectei movimento suficiente. Leve o stick até o fim e tente de novo.';
      this.used.add(r.axis);
      d[id].axis = r.axis;
      d[id].invert = r.sign < 0;
      d[id].center = this.base.axes[r.axis];
      if (id === 'throttle') {
        d.throttleCentered = Math.abs(this.base.axes[r.axis]) < 0.5;
      }
      if (id === 'roll') this.ext = { min: [...raw.axes], max: [...raw.axes] };
    } else if (id === 'extents') {
      for (const a of ['roll', 'pitch', 'yaw', 'throttle']) {
        const k = d[a].axis;
        d[a].min = this.ext.min[k];
        d[a].max = this.ext.max[k];
        if (a !== 'throttle') d[a].center = this.base.axes[k];
        else d[a].center = (d[a].min + d[a].max) / 2;
      }
    } else if (id === 'arm') {
      // botão novo pressionado?
      const b = raw.buttons.findIndex((v, k) => v > 0.5 && !(this.base.buttons[k] > 0.5));
      if (b >= 0) d.arm = { kind: 'button', index: b, threshold: 0.5, invert: false };
      else {
        const r = this.bestAxis(raw, this.used);
        if (!r) return 'Não detectei a chave. Mude a posição e tente de novo.';
        const v = raw.axes[r.axis], b0 = this.base.axes[r.axis];
        d.arm = { kind: 'axis', index: r.axis, threshold: (v + b0) / 2, invert: v < b0 };
        this.used.add(r.axis);
      }
    } else if (id === 'mode') {
      if (!skip) {
        const r = this.bestAxis(raw, this.used);
        if (r) d.mode = { kind: 'axis', index: r.axis, invert: raw.axes[r.axis] < 0 };
        else {
          const b = raw.buttons.findIndex((v, k) => v > 0.5 && !(this.base.buttons[k] > 0.5) && !(d.arm.kind === 'button' && d.arm.index === k));
          if (b >= 0) d.mode = { kind: 'button', index: b };
        }
      } else d.mode = { kind: 'none', index: 0 };
      this.input.mapping = d;
      this.input.save();
    }
    if (this.i < this.steps.length - 1) this.i++;
    this.onUpdate?.();
    return '';
  }
}
