// Painel de configurações (abas) — tudo em português.
import { VERSIONS, BATTERIES } from '../sim/params.js';
import { stickToRate, activeModes } from '../sim/fc.js';
import { parseDump, profileName, rateProfileName } from '../sim/bfdump.js';
import { CalibrationWizard, defaultMapping } from './input.js';
import { saveSettings, defaultSettings, rebuildFc } from './settings.js';

const TABS = [
  ['drone', 'Drone'], ['controle', 'Controle'], ['betaflight', 'Betaflight'], ['camera', 'Câmera/O4'],
  ['rates', 'Rates'], ['pid', 'PID/Filtros'], ['ambiente', 'Ambiente'], ['ajuda', 'Ajuda'],
];

export class SettingsPanel {
  constructor(app) {
    this.app = app;
    this.el = document.getElementById('panel');
    this.tabsEl = document.getElementById('tabs');
    this.body = document.getElementById('tabbody');
    this.tab = 'controle';
    this.wizard = null;
    this.wizMsg = '';
    for (const [id, name] of TABS) {
      const b = document.createElement('button');
      b.textContent = name;
      b.onclick = () => { this.tab = id; this.render(); };
      b.dataset.id = id;
      this.tabsEl.appendChild(b);
    }
  }

  get open() { return this.el.classList.contains('open'); }
  toggle(force) {
    this.el.classList.toggle('open', force ?? !this.open);
    if (this.open) this.render();
  }

  commit(physics = false) {
    saveSettings(this.app.settings);
    if (physics) this.app.applyPhysics();
    else this.app.applyLive();
  }

  field(label, value, onChange, opts = {}) {
    const l = document.createElement('label');
    const s = document.createElement('span');
    s.innerHTML = label;
    l.appendChild(s);
    let inp;
    if (opts.options) {
      inp = document.createElement('select');
      for (const [v, t] of opts.options) {
        const o = document.createElement('option');
        o.value = v; o.textContent = t;
        if (String(v) === String(value)) o.selected = true;
        inp.appendChild(o);
      }
      inp.onchange = () => onChange(inp.value);
    } else if (opts.checkbox) {
      inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.checked = !!value;
      inp.onchange = () => onChange(inp.checked);
    } else {
      inp = document.createElement('input');
      inp.type = 'number';
      inp.value = value;
      if (opts.step) inp.step = opts.step;
      if (opts.min !== undefined) inp.min = opts.min;
      if (opts.max !== undefined) inp.max = opts.max;
      inp.onchange = () => onChange(parseFloat(inp.value));
    }
    l.appendChild(inp);
    this.body.appendChild(l);
    return inp;
  }

  h(text) { const h = document.createElement('h3'); h.textContent = text; this.body.appendChild(h); }
  p(html, cls = 'muted') { const p = document.createElement('p'); p.className = cls; p.innerHTML = html; this.body.appendChild(p); return p; }

  render() {
    for (const b of this.tabsEl.children) b.classList.toggle('on', b.dataset.id === this.tab);
    this.body.innerHTML = '';
    this['tab_' + this.tab]();
  }

  // ------------------------------------------------------------ abas
  tab_drone() {
    const s = this.app.settings;
    this.h('Configuração do drone');
    this.field('Versão', s.config.version, (v) => { s.config.version = v; s.cam.fovDeg = null; this.commit(true); this.render(); },
      { options: Object.entries(VERSIONS).map(([k, v]) => [k, v.label]) });
    this.field('Bateria', s.config.battery, (v) => { s.config.battery = v; this.commit(true); this.render(); },
      { options: Object.entries(BATTERIES).map(([k, v]) => [k, v.label]) });
    this.field('Carga inicial (%)', Math.round((s.config.batteryStartSoc ?? 1) * 100), (v) => { s.config.batteryStartSoc = Math.max(5, Math.min(100, v)) / 100; this.commit(true); }, { min: 5, max: 100 });
    this.field('Hélices "props out" (sentido invertido)', s.config.propsOut, (v) => { s.config.propsOut = v; this.commit(true); }, { checkbox: true });
    const q = this.app.sim.quad;
    this.h('Valores calculados');
    this.p(`Peso total (AUW): <b>${(q.mass * 1000).toFixed(1)} g</b><br>
      Inércia Ixx/Iyy/Izz: ${q.inertia.map((x) => (x * 1e7).toFixed(0)).join(' / ')} g·cm²<br>
      Motores LAVA 1102 14000KV, hélice GF 45mm 3 pás, AIO F4 20A, Betaflight 4.5.<br>
      Veja <code>docs/FISICA.md</code> para as fontes e equações.`);
  }

  tab_controle() {
    const app = this.app;
    const inp = app.input;
    this.h('DJI FPV Remote Controller 3');
    this.p(`Conecte o RC3 ao computador com um cabo USB-C <b>de dados</b> (o cabo de carga sozinho às vezes não é reconhecido). Ele aparece como joystick. Mexa um stick para o navegador "acordar" o controle e então rode a calibração.<br>
      Dica: no RC3 o throttle vem com mola no centro. Para voar como num drone de verdade, ajuste o parafuso de tensão/mola do throttle (veja o manual do RC3) — o simulador funciona nos dois casos.`);
    // ---- conexão direta (WebHID) + diagnóstico
    const hidBox = document.createElement('div');
    hidBox.id = 'wizard';
    hidBox.innerHTML = `<b>O controle não aparece?</b> Clique abaixo para ler o RC3 direto pela USB (WebHID — só Chrome/Edge).
      Na janela que abrir, escolha o dispositivo DJI e clique em "Conectar".`;
    const hb = document.createElement('button');
    hb.className = 'primary';
    hb.textContent = 'Conectar RC3 direto (USB/WebHID)';
    hb.style.margin = '8px 6px 0 0';
    hb.onclick = async () => { if (await inp.hid.request(false)) inp.onHidConnected(); this.render(); };
    const hb2 = document.createElement('button');
    hb2.textContent = 'Mostrar todos os dispositivos HID';
    hb2.onclick = async () => { if (await inp.hid.request(true)) inp.onHidConnected(); this.render(); };
    hidBox.appendChild(hb); hidBox.appendChild(hb2);
    const diag = document.createElement('div');
    diag.id = 'diag';
    diag.className = 'muted';
    diag.style.marginTop = '8px';
    hidBox.appendChild(diag);
    const tips = document.createElement('details');
    tips.innerHTML = `<summary style="cursor:pointer;margin-top:8px">Checklist de problemas (o que já resolveu para outros pilotos)</summary>
      <ol class="muted" style="padding-left:18px">
        <li><b>Ligue o RC3 antes</b> de plugar o cabo (aperte o botão de energia uma vez e depois segure). Ele entra no modo simulador sozinho ao conectar na USB.</li>
        <li>Use um cabo <b>USB-C de dados</b>. Cabo só de carga é a causa mais comum de "não aparece nada".</li>
        <li>Plugue direto numa porta do PC (ou num hub com fonte). Evite hub sem alimentação e porta frontal fraca.</li>
        <li>Depois de plugar, <b>clique na página e mexa um stick</b>: o Chrome só mostra joysticks depois de um movimento com a aba em foco.</li>
        <li><b>Windows:</b> aperte Win+R, digite <code>joy.cpl</code> e Enter. Se o "DJI Virtual Joystick" aparecer lá e os sticks se mexerem em Propriedades, o Windows vê o controle. Se não aparecer, olhe no Gerenciador de Dispositivos (às vezes ele aparece com driver libusb/WinUSB do DJI Assistant 2; nesse caso o WebHID e a Gamepad API não enxergam).</li>
        <li><b>macOS:</b> o macOS não trata o RC3 como gamepad. Use o botão "Conectar RC3 direto" acima.</li>
        <li>Se nada funcionar: desligue o RC3 segurando o botão de energia ~3 s, desplugue, ligue de novo e replugue.</li>
      </ol>`;
    hidBox.appendChild(tips);
    this.body.appendChild(hidBox);

    const st = document.createElement('div');
    st.id = 'live-axes';
    this.body.appendChild(st);
    const btn = document.createElement('button');
    btn.className = 'primary';
    btn.textContent = this.wizard ? 'Reiniciar calibração' : 'Iniciar calibração';
    btn.onclick = () => {
      const hints = [0, 1, 2, 3].map((ch) => (app.settings.fc.aux || []).filter((a) => a.channel === ch).map((a) => `${a.name} ${a.min}–${a.max}`).join(', '));
      this.wizard = new CalibrationWizard(inp, () => this.render(), hints);
      this.wizMsg = '';
      this.render();
    };
    this.body.appendChild(btn);
    const rst = document.createElement('button');
    rst.textContent = 'Mapeamento padrão';
    rst.style.marginLeft = '6px';
    rst.onclick = () => { inp.mapping = defaultMapping(); inp.save(); this.render(); };
    this.body.appendChild(rst);
    if (this.wizard) {
      const w = document.createElement('div');
      w.id = 'wizard';
      w.innerHTML = `<b>Passo ${this.wizard.i + 1}/${this.wizard.steps.length}</b><p>${this.wizard.current.text}</p><p style="color:#ff8">${this.wizMsg}</p>`;
      if (this.wizard.current.id !== 'done') {
        const nx = document.createElement('button');
        nx.className = 'primary'; nx.textContent = 'Próximo';
        nx.onclick = () => { this.wizMsg = this.wizard.next(false); this.render(); };
        w.appendChild(nx);
        if (this.wizard.current.id === 'aux') {
          const sk = document.createElement('button');
          sk.textContent = 'Pular'; sk.style.marginLeft = '6px';
          sk.onclick = () => { this.wizMsg = this.wizard.next(true); this.render(); };
          w.appendChild(sk);
        }
      } else {
        const ok = document.createElement('button');
        ok.textContent = 'Fechar'; ok.onclick = () => { this.wizard = null; this.render(); };
        w.appendChild(ok);
      }
      this.body.appendChild(w);
    }
    this.field('Zona morta (deadband)', inp.mapping.deadband, (v) => { inp.mapping.deadband = Math.max(0, Math.min(0.2, v)); inp.save(); }, { step: 0.005 });
    for (const a of ['roll', 'pitch', 'yaw', 'throttle']) {
      this.field(`Inverter ${a}`, inp.mapping[a].invert, (v) => { inp.mapping[a].invert = v; inp.save(); }, { checkbox: true });
    }
    this.h('Teclado (alternativa)');
    this.p(`<kbd>W</kbd>/<kbd>S</kbd> throttle, <kbd>X</kbd> corta throttle, <kbd>A</kbd>/<kbd>D</kbd> yaw, setas = pitch/roll, <kbd>Espaço</kbd> armar, <kbd>F</kbd> crash flip (turtle), <kbd>1</kbd> ACRO <kbd>2</kbd> HORIZON <kbd>3</kbd> ANGLE, <kbd>R</kbd> reset, <kbd>C</kbd> câmera, <kbd>T</kbd> blackbox, <kbd>G</kbd> volta para o controle.<br>
      Se uma função (ARM, modo, turtle) não tiver chave AUX calibrada, a tecla correspondente continua funcionando com o controle.`);
    this.liveTimer = () => this.updateLive();
  }

  updateLive() {
    const el = document.getElementById('live-axes');
    if (!el) return;
    const dg = document.getElementById('diag');
    if (dg) {
      const inp = this.app.input;
      const pads = inp.pads();
      const hid = inp.hid;
      dg.innerHTML = `Gamepad API: ${pads.length ? pads.map((p) => `<br>• ${p.id} (${p.axes.length} eixos, ${p.buttons.length} botões)`).join('') : 'nenhum joystick visível'}<br>
        WebHID: ${!navigator.hid ? 'não suportado neste navegador' : hid.device ? `conectado a ${hid.id}, ${hid.reports} pacotes recebidos (tamanho ${hid.lastLen} bytes)${hid.reports === 0 ? ' — nenhum dado ainda: mexa um stick' : ''}` : 'não conectado'}${hid.error ? `<br><span style="color:#f86">${hid.error}</span>` : ''}`;
    }
    const raw = this.app.input.lastRaw;
    const rc = this.app.lastRc;
    if (this.wizard) this.wizard.tick();
    let html = `<div class="muted">Controle: ${raw ? raw.id : '<b style="color:#f86">nenhum detectado</b>'} — fonte ativa: ${rc?.source ?? '-'}</div><div class="bars">`;
    const bar = (name, v, lo = -1) => {
      const f = (v - lo) / (1 - lo);
      const left = lo < 0 ? Math.min(50, f * 100) : 0;
      const w = lo < 0 ? Math.abs(f * 100 - 50) : f * 100;
      return `<span>${name}</span><div class="bar"><i style="left:${left}%;width:${w}%"></i></div><span>${v.toFixed(2)}</span>`;
    };
    if (rc) {
      html += bar('Roll', rc.roll) + bar('Pitch', rc.pitch) + bar('Yaw', rc.yaw) + bar('Throttle', rc.throttle, 0);
      html += `<span>ARM</span><span>${rc.armSwitch ? 'LIGADO' : 'desligado'}</span><span></span><span>Modo</span><span>${this.app.sim.fc.turtle ? 'TURTLE' : this.app.sim.fc.mode.toUpperCase()}</span><span></span>`;
      if (rc.aux) {
        const act = activeModes(this.app.settings.fc, rc.aux);
        rc.aux.forEach((v, i) => {
          const names = (this.app.settings.fc.aux || []).filter((a) => a.channel === i).map((a) => (act.has(a.name) && v >= a.min && v <= a.max + 1 ? `<b style="color:#ff6a2b">${a.name}</b>` : a.name)).join(' ');
          html += `<span>AUX${i + 1}</span><span>${v === null ? '<i class="muted">não calibrado</i>' : `${v} µs`} ${names}</span><span></span>`;
        });
      }
    }
    html += '</div>';
    if (raw) html += `<div class="muted">Eixos brutos: ${raw.axes.map((v, i) => `${i}:${v.toFixed(2)}`).join('  ')}<br>Botões: ${raw.buttons.map((v, i) => (v > 0.5 ? i : null)).filter((x) => x !== null).join(', ') || '-'}</div>`;
    el.innerHTML = html;
  }

  tab_betaflight() {
    const app = this.app;
    const s = app.settings;
    const dump = parseDump(s.dumpText || '');
    this.h('Configuração carregada');
    this.p(`<b>${s.fc.craftName || 'sem nome'}</b> — ${s.fc.firmware || 'versão desconhecida'}<br>
      Por padrão o simulador usa o <b>dump de fábrica do Pavo Pico II O4</b> (BetaFPV), que você mandou.`, '');
    const pids = Object.keys(dump.profiles).map(Number).sort();
    const rates = Object.keys(dump.rateprofiles).map(Number).sort();
    this.field('Perfil de PID', s.pidProfile, (v) => { s.pidProfile = +v; rebuildFc(s); this.commit(true); this.render(); },
      { options: pids.map((i) => [i, `${i + 1}: ${profileName(dump, i)}`]) });
    this.field('Perfil de rates', s.rateProfile, (v) => { s.rateProfile = +v; rebuildFc(s); this.commit(true); this.render(); },
      { options: rates.map((i) => [i, `${i + 1}: ${rateProfileName(dump, i)}`]) });
    if (s.fc.throttleLimitType !== 'OFF' && s.fc.throttleLimitPercent < 100) {
      this.p(`⚠️ Este perfil de rates tem <b>throttle_limit_type = ${s.fc.throttleLimitType}</b> com <b>${s.fc.throttleLimitPercent}%</b>: o stick todo em cima entrega só ${s.fc.throttleLimitPercent}% de motor (bom para aprender, mas o drone fica bem mais fraco). O perfil de rates 2 do seu dump não tem limite.`, '');
    }
    this.h('Resumo');
    const f = s.fc;
    this.p(`PID roll ${f.pid.roll.slice(0, 4).join('/')}, pitch ${f.pid.pitch.slice(0, 4).join('/')}, yaw ${f.pid.yaw.slice(0, 4).join('/')} (P/I/D/F)<br>
      Idle ${(f.motorIdle * 100).toFixed(1)}% · airmode ${f.airmode ? `ligado a partir de ${Math.round(f.airmodeStartThrottle * 100)}% de throttle` : 'desligado'} ·
      TPA ${Math.round(f.tpaRate * 100)}% a partir de ${Math.round(1000 + f.tpaBreakpoint * 1000)}<br>
      Giro LPF1 ${f.gyroLpfHz || 'off'} / LPF2 ${f.gyroLpf2Hz || 'off'} Hz · D-term ${f.dtermLpfHz}${f.dtermLpfDynMaxHz > f.dtermLpfHz ? `–${f.dtermLpfDynMaxHz} (dinâmico)` : ''} / ${f.dtermLpf2Hz} Hz<br>
      Avisos de bateria: ${f.vbatWarning.toFixed(2)} V / ${f.vbatCritical.toFixed(2)} V por célula`);
    this.h('Modos (aux)');
    const t = document.createElement('table');
    t.className = 'pid';
    t.innerHTML = '<tr><th>Modo</th><th>Canal</th><th>Faixa (µs)</th></tr>' + (f.aux || []).map((a) => `<tr><td>${a.name}</td><td>AUX${a.channel + 1}</td><td>${a.min}–${a.max}</td></tr>`).join('');
    this.body.appendChild(t);
    this.h('Importar outro dump / diff');
    this.p('Cole a saída de <code>diff all</code> ou <code>dump all</code> da aba CLI do Betaflight Configurator. PIDs, filtros, rates, limite de throttle, idle, avisos de bateria e modos AUX são lidos.');
    const ta = document.createElement('textarea');
    ta.style.cssText = 'width:100%;height:140px;background:#111318;color:#ddd;border:1px solid #3a3f49;border-radius:4px;font:12px monospace';
    ta.placeholder = '# diff all ...';
    this.body.appendChild(ta);
    const imp = document.createElement('button');
    imp.className = 'primary';
    imp.textContent = 'Importar';
    imp.onclick = () => {
      const d = parseDump(ta.value);
      if (!Object.keys(d.master).length && !Object.values(d.profiles).some((p) => Object.keys(p).length)) { alert('Não encontrei linhas "set ... = ..." nesse texto.'); return; }
      s.dumpText = ta.value;
      s.pidProfile = d.activeProfile;
      s.rateProfile = d.activeRate;
      rebuildFc(s);
      this.commit(true);
      this.render();
    };
    this.body.appendChild(imp);
    const back = document.createElement('button');
    back.textContent = 'Voltar ao dump de fábrica do Pico II';
    back.style.marginLeft = '6px';
    back.onclick = () => { const d = defaultSettings(); s.dumpText = d.dumpText; s.pidProfile = d.pidProfile; s.rateProfile = d.rateProfile; rebuildFc(s); this.commit(true); this.render(); };
    this.body.appendChild(back);
  }

  tab_camera() {
    const s = this.app.settings;
    const ver = VERSIONS[s.config.version];
    this.h('Câmera / DJI O4 → Goggles N3');
    this.field('Lente', s.cam.lens, (v) => { s.cam.lens = v; this.commit(); }, { options: [['fisheye', 'Olho de peixe (real)'], ['rectilinear', 'Retilínea (mais leve)']] });
    this.field('FOV diagonal (°)', s.cam.fovDeg ?? ver.fovDeg, (v) => { s.cam.fovDeg = v; this.commit(); }, { min: 60, max: 175 });
    this.field('Inclinação da câmera (uptilt °)', s.cam.tiltDeg ?? ver.camTiltDeg, (v) => { s.cam.tiltDeg = v; this.commit(); }, { min: -10, max: 60 });
    this.field('Latência de vídeo (ms)', s.cam.latencyMs, (v) => { s.cam.latencyMs = Math.max(0, Math.min(200, v)); this.commit(); }, { min: 0, max: 200 });
    this.field('Qualidade (resolução cubemap)', s.cam.quality, (v) => { s.cam.quality = +v; this.commit(); }, { options: [[384, 'Baixa'], [512, 'Média'], [768, 'Alta'], [1024, 'Ultra']] });
    this.field('OSD mostra tensão média por célula', s.cam.cellAvg, (v) => { s.cam.cellAvg = v; this.commit(); }, { checkbox: true });
    this.p(`O4 Air Unit: sensor 1/2", FOV 117,6°. O4 Pro: 155°. O4 Wide: 159°. Latência típica do O4 ~20–30 ms. Os Goggles N3 mostram 1080p 16:9, por isso a imagem é 16:9.`);
  }

  tab_rates() {
    const s = this.app.settings;
    const r = s.fc.rates;
    this.h('Rates');
    this.field('Tipo', r.type, (v) => { r.type = v; this.commit(); this.render(); }, { options: [['actual', 'Actual (padrão BF 4.x)'], ['betaflight', 'Betaflight (RC Rate/Super)']] });
    for (const ax of ['roll', 'pitch', 'yaw']) {
      this.h(ax.toUpperCase());
      if (r.type === 'actual') {
        this.field('Center sensitivity (°/s)', r[ax].center, (v) => { r[ax].center = v; this.commit(); this.render(); });
        this.field('Max rate (°/s)', r[ax].max, (v) => { r[ax].max = v; this.commit(); this.render(); });
        this.field('Expo (0–1)', r[ax].expo, (v) => { r[ax].expo = v; this.commit(); this.render(); }, { step: 0.01 });
      } else {
        const b = r.bf[ax];
        this.field('RC Rate', b.rc, (v) => { b.rc = v; this.commit(); this.render(); }, { step: 0.01 });
        this.field('Super Rate', b.sr, (v) => { b.sr = v; this.commit(); this.render(); }, { step: 0.01 });
        this.field('RC Expo', b.expo, (v) => { b.expo = v; this.commit(); this.render(); }, { step: 0.01 });
      }
      this.p(`Máx: <b>${stickToRate(s.fc, ax, 1).toFixed(0)} °/s</b>, a 50% do stick: ${stickToRate(s.fc, ax, 0.5).toFixed(0)} °/s`);
    }
    this.h('Throttle');
    this.field('Throttle MID', s.fc.throttleMid, (v) => { s.fc.throttleMid = v; this.commit(); }, { step: 0.01 });
    this.field('Throttle EXPO', s.fc.throttleExpo, (v) => { s.fc.throttleExpo = v; this.commit(); }, { step: 0.01 });
  }

  tab_pid() {
    const s = this.app.settings;
    this.h('PID (mesma escala do Betaflight Configurator)');
    const t = document.createElement('table');
    t.className = 'pid';
    t.innerHTML = '<tr><th></th><th>P</th><th>I</th><th>D max</th><th>F</th><th>D min</th></tr>';
    for (const ax of ['roll', 'pitch', 'yaw']) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<th>${ax}</th>`;
      s.fc.pid[ax].forEach((v, i) => {
        const td = document.createElement('td');
        const inp = document.createElement('input');
        inp.type = 'number'; inp.value = v;
        inp.onchange = () => { s.fc.pid[ax][i] = parseFloat(inp.value); this.commit(); };
        td.appendChild(inp); tr.appendChild(td);
      });
      t.appendChild(tr);
    }
    this.body.appendChild(t);
    this.h('Filtros e motores');
    const f = (label, key, step = 1) => this.field(label, s.fc[key], (v) => { s.fc[key] = v; this.commit(true); }, { step });
    f('Gyro LPF1 (Hz)', 'gyroLpfHz'); f('Gyro LPF2 (Hz)', 'gyroLpf2Hz');
    f('D-term LPF1 (Hz)', 'dtermLpfHz'); f('D-term LPF2 (Hz)', 'dtermLpf2Hz');
    f('RC smoothing (Hz)', 'rcSmoothingHz'); f('Feedforward smoothing (Hz)', 'ffSmoothingHz');
    f('Motor idle (0–1, dshot_idle 550 = 0,055)', 'motorIdle', 0.005);
    f('Motor output limit (0–1)', 'motorOutputLimit', 0.01);
    f('TPA rate (0–1)', 'tpaRate', 0.01); f('TPA breakpoint (0–1)', 'tpaBreakpoint', 0.01);
    f('Angle limit (°)', 'angleLimitDeg'); f('Angle strength', 'angleStrength');
    this.field('Airmode', s.fc.airmode, (v) => { s.fc.airmode = v; this.commit(true); }, { checkbox: true });
    const b = document.createElement('button');
    b.textContent = 'Recarregar do dump (desfaz edições)';
    b.onclick = () => { rebuildFc(s); this.commit(true); this.render(); };
    this.body.appendChild(b);
  }

  tab_ambiente() {
    const s = this.app.settings;
    this.h('Vento');
    this.field('Velocidade do vento (m/s)', s.config.windSpeed, (v) => { s.config.windSpeed = v; this.commit(); }, { step: 0.5, min: 0, max: 15 });
    this.field('Direção (de onde vem, °)', s.config.windDir, (v) => { s.config.windDir = v; this.commit(); });
    this.field('Rajadas (0–1)', s.config.gustiness, (v) => { s.config.gustiness = v; this.commit(); }, { step: 0.05 });
    this.p('Whoops de 80 mm sofrem muito com vento: acima de ~5 m/s o Pico II já fica difícil de controlar em ANGLE.');
    const b = document.createElement('button');
    b.textContent = 'Restaurar todas as configurações';
    b.onclick = () => { this.app.settings = defaultSettings(); this.commit(true); this.render(); };
    this.body.appendChild(b);
  }

  tab_ajuda() {
    this.h('Como voar');
    this.p(`1. Calibre o controle (aba Controle).<br>
      2. Throttle no mínimo, acione a chave de ARM. O OSD mostra <b>DISARMED</b> / avisos.<br>
      3. Modos: ACRO (rate, como o Pico II vem de fábrica no Betaflight), HORIZON e ANGLE (estabilizado) — chave de modo ou teclas 1/2/3.<br>
      4. <kbd>R</kbd> reinicia na plataforma (bateria nova), <kbd>C</kbd> alterna FPV / perseguição / visão de fora (LOS), <kbd>T</kbd> mostra o gráfico tipo blackbox (setpoint vs giro).`, '');
    this.h('O que é simulado');
    this.p(`Bateria LAVA II LiHV com queda de tensão (sag) e recuperação, motores 14000KV com back-EMF e frenagem ativa,
      hélice dutada com perda de empuxo em velocidade, anel de vórtice (prop wash) com turbulência, efeito solo,
      efeito giroscópico das hélices, reação de torque no yaw, arrasto anisotrópico, colisões com atrito,
      e a controladora (Betaflight: rates, PID com escalas reais, filtros, feedforward, TPA, airmode).`, '');
  }
}
