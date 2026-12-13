import * as THREE from 'three';

function noiseCanvas(size, base, vary, blades = 0) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const n = Math.random();
    const k = 1 - vary + vary * 2 * n;
    img.data[i * 4] = Math.min(255, base[0] * k);
    img.data[i * 4 + 1] = Math.min(255, base[1] * k);
    img.data[i * 4 + 2] = Math.min(255, base[2] * k);
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  // manchas maiores para dar sensação de velocidade
  for (let i = 0; i < blades; i++) {
    const x = Math.random() * size, y = Math.random() * size, r = 4 + Math.random() * 30;
    const d = Math.random() < 0.5 ? 0.82 : 1.15;
    g.fillStyle = `rgba(${base[0] * d | 0},${base[1] * d | 0},${base[2] * d | 0},0.35)`;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function buildScene(world, renderer) {
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xbfd6ea, 40, 150);

  // Céu em gradiente
  const skyGeo = new THREE.SphereGeometry(300, 32, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { top: { value: new THREE.Color(0x3d7cc9) }, bottom: { value: new THREE.Color(0xd8e6f2) } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} ',
    fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float h = clamp(vP.y*1.6+0.05,0.0,1.0); gl_FragColor = vec4(mix(bottom, top, pow(h,0.7)),1.0);} ',
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  scene.add(sky);

  scene.add(new THREE.HemisphereLight(0xdfefff, 0x4a5a32, 1.2));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(30, 60, 20);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -40; sc.right = 40; sc.top = 40; sc.bottom = -40; sc.near = 1; sc.far = 150;
  sun.shadow.bias = -0.0005;
  scene.add(sun);
  scene.add(sun.target);

  // Chão
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const grass = noiseCanvas(512, [88, 128, 60], 0.25, 220);
  grass.repeat.set(world.size / 4, world.size / 4);
  grass.anisotropy = aniso;
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(world.size * 2, world.size * 2),
    new THREE.MeshLambertMaterial({ map: grass }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // Trilha de terra
  const dirt = noiseCanvas(256, [140, 112, 80], 0.3, 60);
  dirt.repeat.set(2, 30);
  dirt.anisotropy = aniso;
  const path = new THREE.Mesh(new THREE.PlaneGeometry(3, 80), new THREE.MeshLambertMaterial({ map: dirt }));
  path.rotation.x = -Math.PI / 2; path.position.set(0, 0.005, -10);
  path.receiveShadow = true;
  scene.add(path);

  // Obstáculos
  const concrete = noiseCanvas(256, [150, 150, 145], 0.18, 40);
  concrete.anisotropy = aniso;
  const bark = noiseCanvas(128, [107, 74, 43], 0.3, 20);
  const leaves = noiseCanvas(256, [47, 107, 42], 0.4, 150);
  const mats = new Map();
  const matFor = (o) => {
    const key = o.tag + o.color;
    if (mats.has(key)) return mats.get(key);
    let m;
    if (o.tag === 'bando') m = new THREE.MeshLambertMaterial({ map: concrete, color: 0xffffff });
    else if (o.tag === 'trunk') m = new THREE.MeshLambertMaterial({ map: bark });
    else if (o.tag === 'crown') m = new THREE.MeshLambertMaterial({ map: leaves });
    else if (o.tag === 'gate') m = new THREE.MeshLambertMaterial({ color: o.color, emissive: o.color, emissiveIntensity: 0.25 });
    else m = new THREE.MeshLambertMaterial({ color: o.color });
    mats.set(key, m);
    return m;
  };
  for (const o of world.obstacles) {
    let mesh;
    if (o.type === 'box') {
      const sx = o.max[0] - o.min[0], sy = o.max[1] - o.min[1], sz = o.max[2] - o.min[2];
      mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), matFor(o));
      mesh.position.set((o.max[0] + o.min[0]) / 2, (o.max[1] + o.min[1]) / 2, (o.max[2] + o.min[2]) / 2);
    } else if (o.type === 'cyl') {
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(o.r, o.r * 1.1, o.h, 12), matFor(o));
      mesh.position.set(o.x, o.y0 + o.h / 2, o.z);
    } else {
      mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(o.r, 1), matFor(o));
      mesh.position.set(...o.c);
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }
  return { scene, sun };
}

// Modelo 3D simplificado do Pavo Pico II (para câmera de terceira pessoa / LOS)
export function buildDroneModel(quad) {
  const g = new THREE.Group();
  const cg = quad.cg;
  const inner = new THREE.Group();
  inner.position.set(-cg[0], -cg[1], -cg[2]);
  g.add(inner);
  const black = new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.6 });
  const duct = new THREE.MeshStandardMaterial({ color: 0x222226, roughness: 0.5 });
  const accent = new THREE.MeshStandardMaterial({ color: 0xd8341f, roughness: 0.5 });
  const a = 0.04 / Math.SQRT2;
  const motors = [[a, a], [a, -a], [-a, a], [-a, -a]];
  const props = [];
  for (const [x, z] of motors) {
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.014, 24, 1, true), duct);
    ring.material.side = THREE.DoubleSide;
    ring.position.set(x, 0.003, z);
    inner.add(ring);
    const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0065, 0.01, 12), black);
    motor.position.set(x, 0.0, z);
    inner.add(motor);
    const prop = new THREE.Mesh(
      new THREE.CircleGeometry(0.0225, 24),
      new THREE.MeshBasicMaterial({ color: 0x888888, transparent: true, opacity: 0.25, side: THREE.DoubleSide }),
    );
    prop.rotation.x = -Math.PI / 2;
    prop.position.set(x, 0.006, z);
    inner.add(prop);
    props.push(prop);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.003, 0.03), black);
    arm.position.set(x / 2, 0, z / 2);
    arm.lookAt(new THREE.Vector3(x, 0, z).add(inner.position));
    inner.add(arm);
  }
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.003, 0.034), black);
  inner.add(plate);
  const vtx = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.012, 0.026), new THREE.MeshStandardMaterial({ color: 0x3a3a3e }));
  vtx.position.set(0, 0.014, 0.0);
  inner.add(vtx);
  const cam = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.01, 16), accent);
  cam.rotation.x = Math.PI / 2 - 0.35;
  cam.position.set(0, 0.016, -0.018);
  inner.add(cam);
  const bat = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.0127, 0.062), new THREE.MeshStandardMaterial({ color: 0xc23a1f }));
  bat.position.set(0, -0.0105, 0.002);
  inner.add(bat);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData.props = props;
  return g;
}
