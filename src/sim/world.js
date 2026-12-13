// Mundo: obstáculos simples (caixas alinhadas, cilindros verticais, esferas)
// usados tanto para colisão quanto para renderização.

function gate(list, x, z, rotY, inner = 1.6, elevated = 0, color = 0xff5a1f) {
  const t = 0.12; // espessura da barra
  const H = inner + elevated;
  const half = inner / 2 + t / 2;
  const along = rotY ? 'z' : 'x';
  const mk = (cx, cy, cz, sx, sy, sz) => {
    const [ax, az] = along === 'x' ? [sx, sz] : [sz, sx];
    const [px, pz] = along === 'x' ? [cx, cz] : [cz, cx];
    list.push({ type: 'box', min: [x + px - ax / 2, cy - sy / 2, z + pz - az / 2], max: [x + px + ax / 2, cy + sy / 2, z + pz + az / 2], color, tag: 'gate' });
  };
  mk(-half, H / 2 + t / 2, 0, t, H + t, t); // poste esquerdo
  mk(+half, H / 2 + t / 2, 0, t, H + t, t); // poste direito
  mk(0, H + t, 0, inner + 2 * t, t, t); // barra de cima
  if (elevated > 0) mk(0, elevated - t / 2, 0, inner + 2 * t, t, t);
}

function building(list, x, z, w, d, h, wall = 0.25) {
  const c = 0x8c8c88;
  const door = 2.2, doorH = 2.4;
  // parede norte com 2 janelas
  const seg = (x0, x1, y0, y1, z0, z1) => list.push({ type: 'box', min: [x + x0, y0, z + z0], max: [x + x1, y1, z + z1], color: c, tag: 'bando' });
  const hw = w / 2, hd = d / 2;
  // Norte (z = -hd): janelas
  seg(-hw, -hw + 2, 0, h, -hd, -hd + wall);
  seg(-hw + 4, -1, 0, h, -hd, -hd + wall);
  seg(1, hw - 4, 0, h, -hd, -hd + wall);
  seg(hw - 2, hw, 0, h, -hd, -hd + wall);
  seg(-hw + 2, -hw + 4, 0, 1.0, -hd, -hd + wall);
  seg(-hw + 2, -hw + 4, 2.4, h, -hd, -hd + wall);
  seg(hw - 4, hw - 2, 0, 1.0, -hd, -hd + wall);
  seg(hw - 4, hw - 2, 2.4, h, -hd, -hd + wall);
  seg(-1, 1, 0, 1.2, -hd, -hd + wall);
  seg(-1, 1, 2.2, h, -hd, -hd + wall);
  // Sul (z = +hd): porta grande
  seg(-hw, -door / 2, 0, h, hd - wall, hd);
  seg(door / 2, hw, 0, h, hd - wall, hd);
  seg(-door / 2, door / 2, doorH, h, hd - wall, hd);
  // Leste / Oeste
  seg(-hw, -hw + wall, 0, h, -hd, -1.5);
  seg(-hw, -hw + wall, 0, 1.0, -1.5, 1.5);
  seg(-hw, -hw + wall, 2.6, h, -1.5, 1.5);
  seg(-hw, -hw + wall, 0, h, 1.5, hd);
  seg(hw - wall, hw, 0, h, -hd, hd);
  // laje com buraco
  seg(-hw, -1.5, h, h + wall, -hd, hd);
  seg(1.5, hw, h, h + wall, -hd, hd);
  seg(-1.5, 1.5, h, h + wall, -hd, -1.5);
  seg(-1.5, 1.5, h, h + wall, 1.5, hd);
  // pilares internos
  list.push({ type: 'cyl', x: x - w / 4, z: z, r: 0.2, y0: 0, h, color: 0x7a7a76, tag: 'bando' });
  list.push({ type: 'cyl', x: x + w / 4, z: z, r: 0.2, y0: 0, h, color: 0x7a7a76, tag: 'bando' });
}

export function buildWorld(seed = 7) {
  const list = [];
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };

  // Pista de gates em volta da área de decolagem
  gate(list, 0, -8, 0);
  gate(list, 8, -16, 1);
  gate(list, 0, -24, 0, 1.6, 1.0, 0x1fa2ff);
  gate(list, -10, -18, 1);
  gate(list, -14, -6, 0);
  gate(list, -6, 4, 1, 1.6, 0, 0x29d15b);

  // Bando (prédio abandonado)
  building(list, 22, -10, 12, 9, 3.2);

  // Árvores
  for (let i = 0; i < 46; i++) {
    const a = rnd() * Math.PI * 2;
    const d = 18 + rnd() * 45;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (Math.abs(x - 22) < 9 && Math.abs(z + 10) < 8) continue;
    const h = 3 + rnd() * 3;
    const cr = 1.0 + rnd() * 1.0;
    list.push({ type: 'cyl', x, z, r: 0.15 + rnd() * 0.1, y0: 0, h: h, color: 0x6b4a2b, tag: 'trunk' });
    list.push({ type: 'sphere', c: [x, h + cr * 0.6, z], r: cr, color: 0x2f6b2a, tag: 'crown' });
  }

  // Postes e caixotes
  for (let i = 0; i < 6; i++) list.push({ type: 'cyl', x: -20 + i * 4, z: 12, r: 0.08, y0: 0, h: 4, color: 0xdddddd, tag: 'pole' });
  const crates = [[4, 2], [5.2, 2], [4.6, 3.2], [-4, -12], [12, -4]];
  for (const [x, z] of crates) list.push({ type: 'box', min: [x - 0.5, 0, z - 0.5], max: [x + 0.5, 1, z + 0.5], color: 0xa0743a, tag: 'crate' });
  list.push({ type: 'box', min: [4.1, 1, 2.1], max: [5.1, 2, 3.1], color: 0xa0743a, tag: 'crate' });

  // Plataforma de decolagem
  list.push({ type: 'box', min: [-0.6, 0, -0.6], max: [0.6, 0.05, 0.6], color: 0x333333, tag: 'pad' });

  return { obstacles: list, groundY: 0, size: 160 };
}

// --------------------------------------------------------------- Colisão
// Retorna {n, depth} da penetração de uma esfera (c, r) com o mundo, ou null.
export function sphereContacts(world, c, r, out) {
  out.length = 0;
  if (c[1] - r < world.groundY) out.push({ n: [0, 1, 0], depth: world.groundY - (c[1] - r) });
  for (const o of world.near || world.obstacles) {
    if (o.type === 'box') {
      const px = Math.max(o.min[0], Math.min(c[0], o.max[0]));
      const py = Math.max(o.min[1], Math.min(c[1], o.max[1]));
      const pz = Math.max(o.min[2], Math.min(c[2], o.max[2]));
      const dx = c[0] - px, dy = c[1] - py, dz = c[2] - pz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r * r) continue;
      if (d2 > 1e-12) {
        const d = Math.sqrt(d2);
        out.push({ n: [dx / d, dy / d, dz / d], depth: r - d });
      } else {
        // centro dentro da caixa: sair pelo lado mais próximo
        const pen = [
          [c[0] - o.min[0], [-1, 0, 0]], [o.max[0] - c[0], [1, 0, 0]],
          [c[1] - o.min[1], [0, -1, 0]], [o.max[1] - c[1], [0, 1, 0]],
          [c[2] - o.min[2], [0, 0, -1]], [o.max[2] - c[2], [0, 0, 1]],
        ].sort((a, b) => a[0] - b[0])[0];
        out.push({ n: pen[1], depth: pen[0] + r });
      }
    } else if (o.type === 'cyl') {
      if (c[1] + r < o.y0 || c[1] - r > o.y0 + o.h) continue;
      const dx = c[0] - o.x, dz = c[2] - o.z;
      const d = Math.hypot(dx, dz);
      if (c[1] > o.y0 + o.h) {
        // tampa superior
        if (d < o.r) out.push({ n: [0, 1, 0], depth: o.y0 + o.h - (c[1] - r) });
        else if (d < o.r + r) {
          const ex = o.x + (dx / d) * o.r, ez = o.z + (dz / d) * o.r, ey = o.y0 + o.h;
          const vx = c[0] - ex, vy = c[1] - ey, vz = c[2] - ez;
          const l = Math.hypot(vx, vy, vz);
          if (l < r && l > 1e-9) out.push({ n: [vx / l, vy / l, vz / l], depth: r - l });
        }
        continue;
      }
      if (d < o.r + r && d > 1e-9) out.push({ n: [dx / d, 0, dz / d], depth: o.r + r - d });
    } else if (o.type === 'sphere') {
      const dx = c[0] - o.c[0], dy = c[1] - o.c[1], dz = c[2] - o.c[2];
      const d = Math.hypot(dx, dy, dz);
      if (d < o.r + r && d > 1e-9) out.push({ n: [dx / d, dy / d, dz / d], depth: o.r + r - d });
    }
  }
  return out;
}

// Pré-seleção dos obstáculos próximos (broadphase) para acelerar a colisão.
export function updateBroadphase(world, p, radius = 6) {
  const near = [];
  for (const o of world.obstacles) {
    let dx, dy, dz;
    if (o.type === 'box') {
      dx = Math.max(o.min[0] - p[0], 0, p[0] - o.max[0]);
      dy = Math.max(o.min[1] - p[1], 0, p[1] - o.max[1]);
      dz = Math.max(o.min[2] - p[2], 0, p[2] - o.max[2]);
    } else if (o.type === 'cyl') {
      dx = Math.max(0, Math.hypot(p[0] - o.x, p[2] - o.z) - o.r);
      dy = Math.max(o.y0 - p[1], 0, p[1] - o.y0 - o.h);
      dz = 0;
    } else {
      dx = Math.max(0, Math.hypot(p[0] - o.c[0], p[1] - o.c[1], p[2] - o.c[2]) - o.r);
      dy = 0; dz = 0;
    }
    if (dx * dx + dy * dy + dz * dz < radius * radius) near.push(o);
  }
  world.near = near;
}
