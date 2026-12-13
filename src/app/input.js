import { Rc3Hid } from './rc3hid.js';

// Entrada: Gamepad API (DJI FPV Remote Controller 3 via USB-C aparece como joystick HID)
// + teclado como alternativa. Mapeamento e calibração salvos no localStorage.

const STORE = 'pavo-sim-input-v2';
export const AUX_COUNT = 6;

export function defaultMapping() {
  // Palpite inicial (Modo 2). O assistente de calibração corrige tudo.
  return {
    gamepadId: '',
    roll: { axis: 0, invert: false, min: -1, center: 0, max: 1 },
    pitch: { axis: 1, invert: true, min: -1, center: 0, max: 1 },
    throttle: { axis: 2, invert: false, min: -1, center: 0, max: 1 },
    yaw: { axis: 3, invert: false, min: -1, center: 0, max: 1 },
    // Canais AUX1..AUX6 → eixo ou botão do joystick. Convertidos em µs (1000–2000)
    // e interpretados pelas faixas "aux" do Betaflight (do dump).
    aux: Array.from({ length: AUX_COUNT }, () => ({ kind: 'none', index: 0, invert: false })),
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
    this.kbFlip = false;
    this.kbMode = 'acro';
    this.useKeyboard = false;
    this.lastRaw = null;
    this.hid = new Rc3Hid();
    this.hid.autoConnect().then((ok) => { if (ok) this.onHidConnected(); });
    window.addEventListener('keydown', (e) => {
      if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
      this.keys.add(e.code);
      if (e.code === 'Space') { this.kbArm = !this.kbArm; e.preventDefault(); }
      if (e.code === 'KeyF') this.kbFlip = !this.kbFlip;
      if (e.code === 'Digit1') this.kbMode = 'acro';
      if (e.code === 'Digit2') this.kbMode = 'horizon';
      if (e.code === 'Digit3') this.kbMode = 'angle';
      if (['KeyW', 'KeyS', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyA', 'KeyD'].includes(e.code)) this.useKeyboard = true;
      if (/^Arrow/.test(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
  }

  load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE));
      if (s) { const m = { ...defaultMapping(), ...s }; if (!Array.isArray(m.aux) || m.aux.length < AUX_COUNT) m.aux = defaultMapping().aux; return m; }
    } catch { /* ignore */ }
    return defaultMapping();
  }

  save() { localStorage.setItem(STORE, JSON.stringify(this.mapping)); }

  pads() { return navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : []; }

  gamepad() {
    const pads = this.pads();
    if (!pads.length) return null;
    return pads.find((p) => p.id === this.mapping.gamepadId)
      || pads.find((p) => /dji|2ca3/i.test(p.id))
      || pads.find((p) => p.axes.length >= 4) || pads[0];
  }

  // Estado bruto do controle: WebHID (RC3 direto) tem prioridade sobre a Gamepad API.
  rawState() {
    const h = this.hid.current();
    if (h) return { id: this.hid.id, axes: [...h.axes], buttons: [...h.buttons] };
    const gp = this.gamepad();
    if (!gp) return null;
    return { id: gp.id, axes: [...gp.axes], buttons: gp.buttons.map((b) => b.value) };
  }

  // Ao conectar o RC3 por WebHID pela primeira vez, aplica o mapeamento conhecido
  // (Modo 2: eixo 0 roll, 1 pitch, 2 throttle, 3 yaw; cima = positivo).
  onHidConnected() {
    this.useKeyboard = false;
    if (!/WebHID/.test(this.mapping.gamepadId)) {
      const m = this.mapping;
      const ax = (axis) => ({ axis, invert: false, min: -1, center: 0, max: 1 });
      Object.assign(m, { gamepadId: this.hid.id, roll: ax(0), pitch: ax(1), throttle: ax(2), yaw: ax(3), throttleCentered: true });
      this.save();
    }
  }

  normAxis(raw, m) {
    let v = raw.axes[m.axis] ?? 0;
    // normaliza com min/center/max calibrados
    v = v >= m.center ? (v - m.center) / Math.max(1e-3, m.max - m.center) : (v - m.center) / Math.max(1e-3, m.center - m.min);
    v = Math.max(-1, Math.min(1, v));
    return m.invert ? -v : v;
  }

  // Retorna {roll, pitch, yaw, throttle, aux: [µs|null] | null, kb: {arm, flip, mode}, source}
  read(dt) {
    const raw = this.rawState();
    this.lastRaw = raw;
    const m = this.mapping;
    if (raw && !this.useKeyboard) {
      const db = (x) => (Math.abs(x) < m.deadband ? 0 : (x - Math.sign(x) * m.deadband) / (1 - m.deadband));
      const t = this.normAxis(raw, m.throttle); // -1..1
      const aux = m.aux.map((a) => {
        if (a.kind === 'axis') { const v = raw.axes[a.index] ?? 0; return Math.round(1500 + 500 * (a.invert ? -v : v)); }
        if (a.kind === 'button') { const b = (raw.buttons[a.index] ?? 0) > 0.5; return (a.invert ? !b : b) ? 2000 : 1000; }
        return null;
      });
      return {
        roll: db(this.normAxis(raw, m.roll)),
        pitch: db(this.normAxis(raw, m.pitch)),
        yaw: db(this.normAxis(raw, m.yaw)),
        throttle: Math.max(0, Math.min(1, (t + 1) / 2)),
        aux, kb: this.kbState(), source: raw.id,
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
      aux: null,
      kb: this.kbState(),
      source: 'teclado',
    };
  }

  kbState() { return { arm: this.kbArm, flip: this.kbFlip, mode: this.kbMode }; }
}

// ------------------------------------------------------------------ Assistente de calibração
// Passos: detectar cada eixo pelo maior deslocamento, depois extremos, centro e
// as chaves AUX (na mesma numeração do Betaflight).
export class CalibrationWizard {
  constructor(input, onUpdate, auxHints = []) {
    this.input = input;
    this.onUpdate = onUpdate;
    this.steps = [
      { id: 'center', text: 'Solte os dois sticks (centro). Se o throttle tiver mola, deixe no meio. Clique "Próximo".' },
      { id: 'throttle', text: 'Leve o THROTTLE todo para CIMA e segure. Clique "Próximo".' },
      { id: 'yaw', text: 'Leve o YAW (stick esquerdo) todo para a DIREITA e segure. Clique "Próximo".' },
      { id: 'pitch', text: 'Leve o PITCH (stick direito) todo para FRENTE (cima) e segure. Clique "Próximo".' },
      { id: 'roll', text: 'Leve o ROLL (stick direito) todo para a DIREITA e segure. Clique "Próximo".' },
      { id: 'extents', text: 'Gire os dois sticks em círculos completos várias vezes (registrando extremos). Depois clique "Próximo".' },
    ];
    for (let i = 0; i < 4; i++) {
      const hint = auxHints[i] ? ` No seu Betaflight o AUX${i + 1} controla: <b>${auxHints[i]}</b>.` : '';
      this.steps.push({ id: 'aux', aux: i, text: `Mude de posição a chave/botão que no Betaflight é o <b>AUX${i + 1}</b> (veja a aba Receiver do Configurator) e segure.${hint} Clique "Próximo", ou "Pular" se não usa.` });
    }
    this.steps.push({ id: 'done', text: 'Pronto! Calibração salva. Confira na lista abaixo se cada AUX muda quando você mexe na chave.' });
    this.i = 0;
    this.base = null;
    this.snap = null;
    this.ext = null;
    this.used = new Set();
    this.usedButtons = new Set();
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

  bestAxis(raw, ref, exclude) {
    let best = -1, bd = 0, sign = 1;
    raw.axes.forEach((v, k) => {
      if (exclude.has(k)) return;
      const d = v - (ref.axes[k] ?? 0);
      if (Math.abs(d) > bd) { bd = Math.abs(d); best = k; sign = Math.sign(d); }
    });
    return bd > 0.3 ? { axis: best, sign } : null;
  }

  advance() {
    if (this.i < this.steps.length - 1) this.i++;
    this.snap = this.input.rawState(); // referência para detectar a próxima chave
    this.onUpdate?.();
    return '';
  }

  next(skip = false) {
    const raw = this.input.rawState();
    if (!raw) return 'Nenhum controle detectado. Ligue o DJI FPV Remote Controller 3 pelo cabo USB-C (de dados) e mexa um stick.';
    const d = this.draft;
    const st = this.current;
    if (st.id === 'center') {
      this.base = raw;
      d.gamepadId = raw.id;
    } else if (['throttle', 'yaw', 'pitch', 'roll'].includes(st.id)) {
      const r = this.bestAxis(raw, this.base, this.used);
      if (!r) return 'Não detectei movimento suficiente. Leve o stick até o fim e tente de novo.';
      this.used.add(r.axis);
      d[st.id].axis = r.axis;
      d[st.id].invert = r.sign < 0;
      d[st.id].center = this.base.axes[r.axis];
      if (st.id === 'throttle') d.throttleCentered = Math.abs(this.base.axes[r.axis]) < 0.5;
      if (st.id === 'roll') this.ext = { min: [...raw.axes], max: [...raw.axes] };
    } else if (st.id === 'extents') {
      for (const a of ['roll', 'pitch', 'yaw', 'throttle']) {
        const k = d[a].axis;
        d[a].min = this.ext.min[k];
        d[a].max = this.ext.max[k];
        d[a].center = a === 'throttle' ? (d[a].min + d[a].max) / 2 : this.base.axes[k];
      }
      this.input.mapping = JSON.parse(JSON.stringify(d));
      this.input.save();
    } else if (st.id === 'aux') {
      const slot = d.aux[st.aux];
      if (skip) slot.kind = 'none';
      else {
        const ref = this.snap || this.base;
        const b = raw.buttons.findIndex((v, k) => v > 0.5 && !(ref.buttons[k] > 0.5) && !this.usedButtons.has(k));
        if (b >= 0) { Object.assign(slot, { kind: 'button', index: b, invert: false }); this.usedButtons.add(b); }
        else {
          const r = this.bestAxis(raw, ref, this.used);
          if (!r) return 'Não detectei mudança. Mude a chave de posição (e segure, se for botão) e clique "Próximo" de novo.';
          Object.assign(slot, { kind: 'axis', index: r.axis, invert: false });
          this.used.add(r.axis);
        }
      }
      if (st.aux === 3) { this.input.mapping = d; this.input.save(); }
    }
    return this.advance();
  }
}
