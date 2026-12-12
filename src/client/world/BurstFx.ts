import * as THREE from 'three';

const N = 240;

/** Small droplet bursts: beer foam when glasses clink, a drink splashing on the floor. */
export class BurstFx {
  readonly mesh: THREE.InstancedMesh;
  private readonly pos = new Float32Array(N * 3);
  private readonly vel = new Float32Array(N * 3);
  private readonly life = new Float32Array(N);
  private readonly size = new Float32Array(N);
  private next = 0;
  private active = 0;
  private readonly m = new THREE.Matrix4();
  private readonly c = new THREE.Color();

  constructor() {
    this.mesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(1, 8, 6),
      new THREE.MeshStandardMaterial({ roughness: 0.3, emissive: '#331a00', emissiveIntensity: 0.4 }),
      N,
    );
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.count = N;
    for (let i = 0; i < N; i++) {
      this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      this.mesh.setColorAt(i, this.c.set('#ffffff'));
    }
  }

  /** True while droplets are still flying. */
  get busy(): boolean {
    return this.active > 0;
  }

  /** `up`: fountain (clink) vs a flatter splash on the floor. */
  burst(at: THREE.Vector3, colors: string[], count = 40, up = true): void {
    for (let n = 0; n < count; n++) {
      const i = this.next;
      this.next = (this.next + 1) % N;
      const k = i * 3;
      this.pos[k] = at.x;
      this.pos[k + 1] = at.y;
      this.pos[k + 2] = at.z;
      const a = Math.random() * Math.PI * 2;
      const r = up ? 0.6 + Math.random() * 1.6 : 1.2 + Math.random() * 2;
      this.vel[k] = Math.cos(a) * r;
      this.vel[k + 1] = up ? 2.5 + Math.random() * 2.5 : 1 + Math.random() * 1.6;
      this.vel[k + 2] = Math.sin(a) * r;
      this.life[i] = 0.9 + Math.random() * 0.5;
      this.size[i] = 0.025 + Math.random() * 0.035;
      this.mesh.setColorAt(i, this.c.set(colors[n % colors.length]));
    }
    this.mesh.instanceColor!.needsUpdate = true;
    this.mesh.visible = true;
    this.active = Math.min(N, this.active + count);
  }

  update(dt: number): void {
    if (!this.active) return;
    const step = Math.min(dt, 0.05);
    let alive = 0;
    for (let i = 0; i < N; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= step;
      const k = i * 3;
      if (this.life[i] <= 0) {
        this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0));
        continue;
      }
      alive++;
      this.vel[k + 1] -= 9.8 * step;
      this.pos[k] += this.vel[k] * step;
      this.pos[k + 1] = Math.max(0.01, this.pos[k + 1] + this.vel[k + 1] * step);
      this.pos[k + 2] += this.vel[k + 2] * step;
      if (this.pos[k + 1] <= 0.01) {
        this.vel[k] *= 0.6;
        this.vel[k + 2] *= 0.6;
      }
      const s = this.size[i] * Math.min(1, this.life[i] * 2.5);
      this.m.makeScale(s, this.pos[k + 1] <= 0.011 ? s * 0.3 : s, s).setPosition(this.pos[k], this.pos[k + 1], this.pos[k + 2]);
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (!alive) {
      this.active = 0;
      this.mesh.visible = false;
    }
  }
}
