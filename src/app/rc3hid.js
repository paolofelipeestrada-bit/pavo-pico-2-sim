// Leitura direta do DJI FPV Remote Controller 3 por WebHID (Chrome/Edge).
// Usado quando o navegador não expõe o RC3 pela Gamepad API (comum no macOS).
//
// Formato do relatório (sem report ID), documentado por projetos da comunidade
// (v3rm0n/dji-fpv3, sumanthExp/dji-drone-sim):
//   bytes 0-2  : 24 botões, 1 bit cada
//   bytes 3-4  : stick direito X (roll)       int16 LE, -660..660
//   bytes 5-6  : stick direito Y (pitch)      int16 LE, -660..660 (cima = +)
//   bytes 7-8  : stick esquerdo Y (throttle)  int16 LE, -660..660 (cima = +)
//   bytes 9-10 : stick esquerdo X (yaw)       int16 LE, -660..660
//   bytes 11-12: dial / roda do gimbal        int16 LE, -660..660
// USB: VID 0x2CA3, PID 0x1021. Não precisa de handshake: o RC3 transmite ao ser conectado.

export const DJI_VID = 0x2ca3;
export const RC3_PID = 0x1021;
const FULL = 660;

// Converte um relatório (DataView) em {axes: [-1..1] x5, buttons: [0/1] x24}
export function parseRc3Report(view) {
  const n = view.byteLength;
  if (n < 13) return null;
  const o = n - 13; // tolera report ID ou bytes extras no início
  const axes = [];
  for (let k = 0; k < 5; k++) {
    const v = view.getInt16(o + 3 + 2 * k, true);
    axes.push(Math.max(-1, Math.min(1, v / FULL)));
  }
  const buttons = [];
  for (let b = 0; b < 24; b++) buttons.push((view.getUint8(o + (b >> 3)) >> (b & 7)) & 1);
  return { axes, buttons };
}

export class Rc3Hid {
  constructor() {
    this.device = null;
    this.state = null;
    this.reports = 0;
    this.lastLen = 0;
    this.error = '';
  }

  static supported() { return typeof navigator !== 'undefined' && !!navigator.hid; }

  get id() {
    return this.device ? `${this.device.productName || 'DJI RC3'} (WebHID ${this.device.vendorId.toString(16)}:${this.device.productId.toString(16)})` : '';
  }

  // Reabre automaticamente um RC3 que já foi autorizado antes.
  async autoConnect() {
    if (!Rc3Hid.supported()) return false;
    try {
      const devs = await navigator.hid.getDevices();
      const d = devs.find((x) => x.vendorId === DJI_VID);
      if (d) { await this.open(d); return true; }
    } catch (e) { this.error = String(e.message || e); }
    return false;
  }

  // Precisa ser chamado a partir de um clique (o navegador mostra a lista de dispositivos).
  async request(anyDevice = false) {
    if (!Rc3Hid.supported()) { this.error = 'Este navegador não tem WebHID. Use Chrome ou Edge.'; return false; }
    try {
      const filters = anyDevice ? [] : [{ vendorId: DJI_VID }];
      const devs = await navigator.hid.requestDevice({ filters });
      if (!devs.length) { this.error = 'Nenhum dispositivo escolhido.'; return false; }
      await this.open(devs[0]);
      return true;
    } catch (e) {
      this.error = String(e.message || e);
      return false;
    }
  }

  async open(d) {
    if (this.device && this.device !== d) await this.close();
    if (!d.opened) await d.open();
    this.device = d;
    this.error = '';
    d.oninputreport = (ev) => {
      this.reports++;
      this.lastLen = ev.data.byteLength;
      const s = parseRc3Report(ev.data);
      if (s) { this.state = s; this.lastTime = performance.now(); }
    };
    navigator.hid.addEventListener?.('disconnect', (ev) => {
      if (ev.device === this.device) { this.device = null; this.state = null; this.error = 'RC3 desconectado.'; }
    });
  }

  async close() {
    try { await this.device?.close(); } catch { /* ignore */ }
    this.device = null;
    this.state = null;
  }

  // Estado recente (descarta se parou de chegar relatório há mais de 1 s)
  current() {
    if (!this.state || performance.now() - this.lastTime > 1000) return null;
    return this.state;
  }
}
