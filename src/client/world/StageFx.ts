import * as THREE from 'three';
import { onStage, STAGE } from '../../shared/protocol';
import { radialTexture } from './textures';

const CONFETTI = 2600;
/** How long a confetti burst lives (seconds), including the fade at the end. */
const CONFETTI_LIFE = 13;
const SMOKE = 34;
const COLORS = ['#ff4fa3', '#ffd34d', '#4ecdc4', '#7b6cff', '#ffffff', '#ff7a3d', '#62e86b'];

/**
 * DJ effects that everyone sees: confetti rain over the dance floor and stage smoke.
 * (Strobe and colour cycling are driven by LoungeGame's light update via `strobe`/`rainbow`.)
 */
export class StageFx {
  readonly group = new THREE.Group();
  private readonly confetti: THREE.InstancedMesh;
  private readonly pos = new Float32Array(CONFETTI * 3);
  private readonly vel = new Float32Array(CONFETTI * 3);
  private readonly spin = new Float32Array(CONFETTI * 3);
  private readonly rot = new Float32Array(CONFETTI * 3);
  private confettiUntil = 0;
  private readonly smoke: { sprite: THREE.Sprite; born: number; life: number; vx: number; vz: number }[] = [];
  private smokeStart = -100;
  strobeUntil = 0;
  rainbowUntil = 0;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly s = new THREE.Vector3(1, 1, 1);
  private readonly p = new THREE.Vector3();

  constructor() {
    const geo = new THREE.PlaneGeometry(0.2, 0.32);
    const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
    this.confetti = new THREE.InstancedMesh(geo, mat, CONFETTI);
    this.confetti.frustumCulled = false;
    this.confetti.visible = false;
    const c = new THREE.Color();
    for (let i = 0; i < CONFETTI; i++) this.confetti.setColorAt(i, c.set(COLORS[i % COLORS.length]));
    this.group.add(this.confetti);

    const tex = radialTexture('rgba(235,225,255,0.55)', 'rgba(235,225,255,0)');
    for (let i = 0; i < SMOKE; i++) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0 }));
      sprite.visible = false;
      this.group.add(sprite);
      this.smoke.push({ sprite, born: 0, life: 0, vx: 0, vz: 0 });
    }
  }

  /** True while any effect is still animating (keeps the game off its idle frame rate). */
  busy(t: number): boolean {
    return t < this.confettiUntil || t - this.smokeStart < 10 || t < this.strobeUntil || t < this.rainbowUntil;
  }

  trigger(fx: string, t: number): void {
    if (fx === 'confetti') this.launchConfetti(t);
    else if (fx === 'smoke') this.launchSmoke(t);
    else if (fx === 'strobe') this.strobeUntil = t + 2.6;
    else if (fx === 'colors') this.rainbowUntil = t + 9;
  }

  private launchConfetti(t: number): void {
    this.confettiUntil = t + CONFETTI_LIFE;
    this.confetti.visible = true;
    const width = STAGE.maxX - STAGE.minX;
    const cannons = 7; // a row of cannons along the stage lip
    for (let i = 0; i < CONFETTI; i++) {
      const k = i * 3;
      if (i % 5 < 3) {
        // 60%: blasted up from the cannons, fanning out sideways and over the front rows
        const c = i % cannons;
        const cx = STAGE.minX + 2 + (c / (cannons - 1)) * (width - 4);
        this.pos[k] = cx + (Math.random() - 0.5) * 0.8;
        this.pos[k + 1] = STAGE.height + 0.6;
        this.pos[k + 2] = STAGE.maxZ - 0.6;
        const a = Math.random() * Math.PI * 2;
        const r = Math.random();
        this.vel[k] = Math.cos(a) * (3 + r * 9);
        this.vel[k + 1] = 16 + Math.random() * 14;
        this.vel[k + 2] = Math.sin(a) * (2 + r * 6) + 2.5;
      } else {
        // 40%: dumped from the truss, raining over the whole stage and the dance floor in front of it
        this.pos[k] = STAGE.minX - 2 + Math.random() * (width + 4);
        this.pos[k + 1] = 18 + Math.random() * 5;
        this.pos[k + 2] = STAGE.minZ + 1 + Math.random() * (STAGE.maxZ - STAGE.minZ + 12);
        this.vel[k] = (Math.random() - 0.5) * 2;
        this.vel[k + 1] = -Math.random() * 2;
        this.vel[k + 2] = (Math.random() - 0.5) * 2;
      }
      for (let j = 0; j < 3; j++) {
        this.rot[k + j] = Math.random() * Math.PI * 2;
        this.spin[k + j] = (Math.random() - 0.5) * 14;
      }
    }
  }

  private launchSmoke(t: number): void {
    this.smokeStart = t;
    this.smoke.forEach((s, i) => {
      s.born = t + (i / SMOKE) * 1.2;
      s.life = 5 + Math.random() * 3;
      s.vx = (Math.random() - 0.5) * 0.8;
      s.vz = 0.5 + Math.random() * 1.2;
      s.sprite.position.set(STAGE.minX + 2 + Math.random() * (STAGE.maxX - STAGE.minX - 4), STAGE.height + 0.4, STAGE.maxZ - 1.5 - Math.random() * 3);
      s.sprite.visible = true;
    });
  }

  update(dt: number, t: number): void {
    if (this.confetti.visible) {
      if (t > this.confettiUntil) this.confetti.visible = false;
      else {
        const step = Math.min(dt, 0.05);
        for (let i = 0; i < CONFETTI; i++) {
          const k = i * 3;
          const floor = onStage(this.pos[k], this.pos[k + 2]) ? STAGE.height + 0.02 : 0.02;
          if (this.pos[k + 1] > floor) {
            // flutter: strong drag, slow terminal velocity, a little sideways wobble
            this.vel[k + 1] -= 9.8 * step;
            const drag = Math.exp(-step * 2.2);
            this.vel[k] *= drag;
            this.vel[k + 2] *= drag;
            this.vel[k + 1] = Math.max(this.vel[k + 1] * drag, -2.2);
            this.pos[k] += (this.vel[k] + Math.sin(t * 3 + i) * 0.4) * step;
            this.pos[k + 1] = Math.max(floor, this.pos[k + 1] + this.vel[k + 1] * step);
            this.pos[k + 2] += this.vel[k + 2] * step;
            for (let j = 0; j < 3; j++) this.rot[k + j] += this.spin[k + j] * step;
          } else {
            // landed: lie flat
            this.rot[k] = -Math.PI / 2;
            this.rot[k + 1] = 0;
          }
          this.q.setFromEuler(this.e.set(this.rot[k], this.rot[k + 1], this.rot[k + 2]));
          this.p.set(this.pos[k], this.pos[k + 1], this.pos[k + 2]);
          const fade = Math.min(1, (this.confettiUntil - t) / 2);
          this.s.setScalar(fade);
          this.confetti.setMatrixAt(i, this.m.compose(this.p, this.q, this.s));
        }
        this.confetti.instanceMatrix.needsUpdate = true;
      }
    }
    if (t - this.smokeStart < 10) {
      for (const s of this.smoke) {
        const age = t - s.born;
        const mat = s.sprite.material as THREE.SpriteMaterial;
        if (age < 0 || age > s.life) {
          mat.opacity = 0;
          s.sprite.visible = age < 0;
          continue;
        }
        const u = age / s.life;
        s.sprite.position.x += s.vx * dt;
        s.sprite.position.z += s.vz * dt;
        s.sprite.position.y += 0.25 * dt;
        s.sprite.scale.setScalar(2.5 + u * 6);
        mat.opacity = Math.min(1, age / 0.6) * (1 - u) * 0.85;
      }
    }
  }
}
