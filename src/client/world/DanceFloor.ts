import * as THREE from 'three';
import { danceSpot, FLOOR, type DanceState } from '../../shared/dance';

/** Draw all 144 tiles in one call. Pulse and tint are constant within a tile. */
export class DanceFloor {
  readonly root = new THREE.Group();
  private readonly canvas = document.createElement('canvas');
  private readonly banner: THREE.CanvasTexture;
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)');
  private caption = '';
  private readonly matrix = new THREE.Matrix4();
  private readonly tint = new THREE.Color();
  private readonly slots = new Int8Array(FLOOR.capacity).fill(-1);
  private readonly colors = new Uint32Array(FLOOR.capacity);
  private readonly beams = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(.12, .98, 5, 20, 1, true),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `
        varying vec3 tint;
        varying float intensity;
        void main() {
          tint = instanceColor;
          intensity = .055 + .19 * pow(uv.y, 4.) + .35 * pow(1. - uv.y, 14.);
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec3 tint;
        varying float intensity;
        void main() { gl_FragColor = vec4(tint, intensity); }`,
    }), FLOOR.capacity,
  );
  private readonly material = new THREE.ShaderMaterial({
    uniforms: { beat: { value: 0 }, playing: { value: 0 }, halfSize: { value: FLOOR.half } },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 colorTile;
      varying float pulse;
      uniform float beat;
      uniform float halfSize;
      void main() {
        vec2 cell = vec2(gl_InstanceID % 12, gl_InstanceID / 12);
        vUv = cell + uv;
        float dist = length(cell-5.5);
        pulse = .5+.5*cos(beat*3.14159265-dist*1.4);
        colorTile = mix(vec3(.11,.78,1.),vec3(1.,.12,.57),.5+.5*sin(dist+beat*.78539816));
        vec2 xy = (position.xy + (cell - 5.5) * (2. * halfSize)) / 12.;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(xy,0.,1.);
      }`,
    fragmentShader: `
      varying vec2 vUv;
      varying vec3 colorTile;
      varying float pulse;
      uniform float playing;
      void main() {
        vec2 q = abs(fract(vUv)-.5);
        float edge = max(q.x,q.y);
        float tile = 1.-smoothstep(.46,.5,edge);
        float light = .21+.33*pulse+.14*playing+.17*smoothstep(.29,.46,edge);
        float border = max(abs(vUv.x-6.),abs(vUv.y-6.));
        gl_FragColor = vec4(mix(vec3(.045,.032,.11),colorTile*light,tile)
          +colorTile*smoothstep(5.856,5.94,border),1.);
      }`,
  });

  constructor() {
    this.root.position.set(FLOOR.x, 0, FLOOR.z);
    const plane = new THREE.PlaneGeometry(FLOOR.half * 2, FLOOR.half * 2);
    const grid = new THREE.InstancedBufferGeometry();
    grid.setIndex(plane.index);
    grid.setAttribute('position', plane.attributes.position);
    grid.setAttribute('uv', plane.attributes.uv);
    grid.instanceCount = 144;
    const tiles = new THREE.Mesh(grid, this.material);
    tiles.rotation.x = -Math.PI / 2;
    tiles.position.y = .008;
    this.beams.setColorAt(0, new THREE.Color());
    this.beams.count = 0;
    this.beams.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2.5, 0), 7);
    this.canvas.width = 1024;
    this.canvas.height = 192;
    this.banner = new THREE.CanvasTexture(this.canvas);
    this.banner.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.125),
      new THREE.MeshBasicMaterial({ map: this.banner, side: THREE.DoubleSide, toneMapped: false, transparent: true, depthWrite: false }));
    sign.position.set(0, 4.25, -3.85);
    this.root.add(tiles, sign, this.beams);
    this.sync(null);
  }

  sync(state: DanceState | null) {
    const dancers = state?.players ?? [];
    const { matrix, tint } = this;
    this.beams.count = dancers.length;
    let lead = dancers[0];
    dancers.forEach((player, i) => {
      if (player.score > lead.score) lead = player;
      if (this.slots[i] !== player.slot) {
        this.slots[i] = player.slot;
        const spot = danceSpot(player.slot);
        const dx = spot.x - FLOOR.x;
        matrix.makeShear(0, 0, dx * .13, -.25, 0, 0);
        matrix.setPosition(dx * 1.325, 2.52, spot.z - FLOOR.z - .625);
        this.beams.setMatrixAt(i, matrix);
        this.beams.instanceMatrix.needsUpdate = true;
      }
      const color = player.grade === 'PERFECT' ? 0xffc543 : player.slot % 2 === 0 ? 0x52ebff : 0xff69b1;
      if (this.colors[i] !== color) {
        this.colors[i] = color;
        this.beams.setColorAt(i, tint.set(color));
        this.beams.instanceColor!.needsUpdate = true;
      }
    });
    const caption = lead ? `★  ${lead.name}   ·   ${lead.score}   ·   ×${lead.combo}` : '←   ↑   ↓   →     •     1 – 8 NGƯỜI';
    if (this.caption === caption) return;
    this.caption = caption;
    const ctx = this.canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 1024, 192);
    const gradient = ctx.createLinearGradient(0, 0, 1024, 0);
    gradient.addColorStop(0, '#54e9ff');
    gradient.addColorStop(.5, '#fff6ff');
    gradient.addColorStop(1, '#ff64ac');
    ctx.fillStyle = '#130e29';
    ctx.strokeStyle = gradient;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(8, 8, 1008, 176, 42);
    ctx.fill();
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = gradient;
    ctx.font = 'italic 900 76px system-ui';
    ctx.fillText('DANCE  BATTLE', 512, 94);
    ctx.font = '700 36px system-ui';
    ctx.fillText(caption, 512, 150, 920);
    this.banner.needsUpdate = true;
  }

  update(beat: number | null, time: number) {
    this.material.uniforms.beat.value = this.reduced.matches ? 0 : beat ?? time * .5;
    this.material.uniforms.playing.value = beat === null ? 0 : 1;
  }

  dispose() {
    this.beams.dispose();
    this.root.traverse(obj => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        obj.material.dispose();
      }
    });
    this.banner.dispose();
  }
}
