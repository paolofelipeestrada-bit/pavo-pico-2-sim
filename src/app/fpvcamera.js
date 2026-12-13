// Câmera FPV: renderiza um cubemap a partir da posição da câmera do O4 e
// projeta com lente olho-de-peixe equidistante (r = f·θ), reproduzindo o FOV
// diagonal real (117,6° O4 / 155° O4 Pro / 159° O4 Wide) sem a distorção
// "esticada" de uma câmera retilínea. Modo retilíneo disponível para PCs fracos.

import * as THREE from 'three';

export class FpvCamera {
  constructor(renderer) {
    this.renderer = renderer;
    this.size = 768;
    this.cubeRT = new THREE.WebGLCubeRenderTarget(this.size, { generateMipmaps: false, minFilter: THREE.LinearFilter });
    this.cubeCam = new THREE.CubeCamera(0.01, 400, this.cubeRT);
    this.rectCam = new THREE.PerspectiveCamera(90, 16 / 9, 0.01, 400);
    this.orient = new THREE.Matrix3();
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        env: { value: this.cubeRT.texture },
        rot: { value: this.orient },
        aspect: { value: 16 / 9 },
        halfFov: { value: (117.6 / 2) * Math.PI / 180 },
        vignette: { value: 0.35 },
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        uniform samplerCube env; uniform mat3 rot; uniform float aspect; uniform float halfFov; uniform float vignette;
        varying vec2 vUv;
        void main(){
          vec2 p = (vUv * 2.0 - 1.0) * vec2(aspect, 1.0);
          float diag = length(vec2(aspect, 1.0));
          float r = length(p) / diag;          // 0 no centro, 1 no canto
          float th = r * halfFov;              // equidistante
          vec2 d2 = length(p) > 1e-6 ? normalize(p) : vec2(0.0);
          vec3 dir = vec3(sin(th) * d2.x, sin(th) * d2.y, -cos(th));
          vec3 w = rot * dir;
          vec3 c = textureCube(env, w).rgb;
          c *= 1.0 - vignette * pow(r, 2.4);
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
      depthTest: false,
      depthWrite: false,
    });
    this.quadScene = new THREE.Scene();
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.quadScene.add(quad);
    this.orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.lens = 'fisheye';
    this.fovDeg = 117.6;
  }

  setQuality(size) {
    if (size === this.size) return;
    this.size = size;
    this.cubeRT.dispose();
    this.cubeRT = new THREE.WebGLCubeRenderTarget(size, { generateMipmaps: false, minFilter: THREE.LinearFilter });
    this.cubeCam = new THREE.CubeCamera(0.01, 400, this.cubeRT);
    this.mat.uniforms.env.value = this.cubeRT.texture;
  }

  // position: THREE.Vector3, quaternion: THREE.Quaternion (orientação da câmera; olha para -Z)
  render(scene, position, quaternion, aspect, hide) {
    if (this.lens === 'rectilinear') {
      const cam = this.rectCam;
      cam.aspect = aspect;
      // FOV diagonal → vertical (retilíneo, limitado a 130° diagonal)
      const diag = Math.min(this.fovDeg, 130) * Math.PI / 180;
      const dn = Math.tan(diag / 2) / Math.hypot(aspect, 1);
      cam.fov = 2 * Math.atan(dn) * 180 / Math.PI;
      cam.position.copy(position);
      cam.quaternion.copy(quaternion);
      cam.updateProjectionMatrix();
      this.renderer.render(scene, cam);
      return;
    }
    if (hide) hide.visible = false;
    this.cubeCam.position.copy(position);
    this.cubeCam.update(this.renderer, scene);
    if (hide) hide.visible = true;
    const m4 = new THREE.Matrix4().makeRotationFromQuaternion(quaternion);
    this.orient.setFromMatrix4(m4);
    this.mat.uniforms.aspect.value = aspect;
    this.mat.uniforms.halfFov.value = (this.fovDeg / 2) * Math.PI / 180;
    this.renderer.render(this.quadScene, this.orthoCam);
  }
}
