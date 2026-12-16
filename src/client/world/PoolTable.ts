import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { POOL, POOL_COLORS, POOL_POCKETS, POOL_SNAPSHOT_MS, rackPool, type PoolBall, type PoolState } from '../../shared/pool';
import { PoolGuide, type PoolPreview } from './PoolGuide';
import type { Box } from './colliders';

const width = (POOL.halfX + POOL.rail) * 2 * POOL.scale;
const depth = (POOL.halfZ + POOL.rail) * 2 * POOL.scale;
const radius = POOL.radius * POOL.scale;
const PLAYBACK_DELAY_MS = POOL_SNAPSHOT_MS * 1.5;
type BallFrame = { at: number; balls: PoolBall[] };

export const POOL_COLLIDER: Box = {
  minX: POOL.x - width / 2, maxX: POOL.x + width / 2,
  minZ: POOL.z - depth / 2, maxZ: POOL.z + depth / 2,
};

const parts = (color: string, geometry: THREE.BufferGeometry[]) => {
  const mesh = new THREE.Mesh(mergeGeometries(geometry), new THREE.MeshStandardMaterial({ color, roughness: 0.78 }));
  for (const part of geometry) part.dispose();
  mesh.receiveShadow = true;
  return mesh;
};

const box = (w: number, h: number, d: number, x: number, y: number, z: number) =>
  new THREE.BoxGeometry(w, h, d).translate(x, y, z);

export class PoolTable {
  readonly root = new THREE.Group();
  private readonly guide = new PoolGuide();
  private readonly balls = new THREE.InstancedMesh(
    new THREE.SphereGeometry(radius, 12, 8), new THREE.MeshStandardMaterial({ roughness: 0.36 }), 16,
  );
  private readonly stripes = new THREE.InstancedMesh(
    new THREE.SphereGeometry(radius * 1.01, 12, 4, 0, Math.PI * 2, Math.PI * 0.35, Math.PI * 0.3).rotateX(Math.PI / 2),
    new THREE.MeshStandardMaterial({ roughness: 0.36 }), 7,
  );
  private readonly transform = new THREE.Matrix4();
  private targets = rackPool().sort((a, b) => a.id - b.id);
  private readonly frames: BallFrame[] = [];
  private rolling = false;

  constructor() {
    this.root.position.set(POOL.x, 0, POOL.z);
    const body = [box(width, 0.28, depth, 0, POOL.height - 0.15, 0)];
    for (const x of [-width * 0.38, width * 0.38]) {
      for (const z of [-depth * 0.34, depth * 0.34]) {
        body.push(box(0.42, 1.04, 0.42, x, 0.52, z));
      }
    }
    const rails: THREE.BufferGeometry[] = [];
    const markers: THREE.BufferGeometry[] = [];
    const clothX = POOL.halfX * POOL.scale;
    const clothZ = POOL.halfZ * POOL.scale;
    const thickness = POOL.rail * POOL.scale;
    const railY = POOL.height + 0.055;
    for (const sign of [-1, 1]) {
      const z = sign * (clothZ + thickness / 2);
      rails.push(box(thickness, 0.15, 2 * clothZ - 0.3, sign * (clothX + thickness / 2), railY, 0));
      for (const x of [-clothX / 2, clothX / 2]) {
        rails.push(box(clothX - 0.28, 0.15, thickness, x, railY, z));
      }
      for (const x of [-0.75, -0.5, -0.25, 0.25, 0.5, 0.75]) {
        markers.push(box(0.055, 0.012, 0.055, clothX * x, railY + 0.08, z));
      }
    }
    const pockets = POOL_POCKETS.map(({ x, z }) =>
      new THREE.CylinderGeometry(POOL.pocketRadius * POOL.scale * 1.13, POOL.pocketRadius * POOL.scale, 0.024, 18)
        .translate(x * POOL.scale, POOL.height + 0.008, z * POOL.scale),
    );
    this.root.add(
      parts('#482b24', body), parts('#6d4634', rails), parts('#e6c48e', markers), parts('#0a1010', pockets),
      parts('#176849', [box(clothX * 2, 0.025, clothZ * 2, 0, POOL.height - 0.012, 0)]),
      this.balls, this.stripes, this.guide.root,
    );
    for (let id = 0; id < 16; id++) {
      this.balls.setColorAt(id, new THREE.Color(id > 8 ? POOL_COLORS[0] : POOL_COLORS[id]));
      if (id > 8) this.stripes.setColorAt(id - 9, new THREE.Color(POOL_COLORS[id]));
    }
    this.balls.frustumCulled = this.stripes.frustumCulled = false;
    this.balls.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.stripes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.drawBalls(this.targets, this.targets, 1);
  }

  setState(state: PoolState | null): void {
    const wasRolling = this.rolling;
    this.rolling = state?.phase === 'rolling';
    this.targets = [...(state?.balls ?? rackPool())].sort((a, b) => a.id - b.id);
    const now = performance.now();
    if (wasRolling && (this.rolling || state?.phase === 'aim' || state?.phase === 'finished')) {
      const last = this.frames[this.frames.length - 1];
      // Play samples at the simulation cadence. After a gap, resume from the last known pose.
      last.at = Math.max(last.at, now);
      this.frames.push({ at: last.at + POOL_SNAPSHOT_MS, balls: this.targets });
      return;
    }

    this.frames.length = 0;
    if (this.rolling) this.frames.push({ at: now + PLAYBACK_DELAY_MS, balls: this.targets });
    this.drawBalls(this.targets, this.targets, 1);
  }

  setPreview(preview: PoolPreview): void {
    this.guide.setPreview(preview, this.targets);
  }

  setPower(power: number): void {
    this.guide.setPower(power);
  }

  /** True while a shot is still being replayed. */
  get busy(): boolean {
    return this.frames.length > 1;
  }

  update(now: number): void {
    while (this.frames.length > 2 && this.frames[1].at <= now) this.frames.shift();
    const [from, to] = this.frames;
    if (!to || now < from.at) return;
    const blend = Math.min(1, (now - from.at) / (to.at - from.at));
    this.drawBalls(from.balls, to.balls, blend);
    if (blend === 1) this.frames.shift();
  }

  private drawBalls(from: PoolBall[], to: PoolBall[], blend: number): void {
    for (const target of to) {
      const { id } = target;
      const source = from[id];
      const x = source.x + (target.x - source.x) * blend;
      const z = source.z + (target.z - source.z) * blend;
      const y = (source.y ?? 0) + ((target.y ?? 0) - (source.y ?? 0)) * blend;
      const pocketed = blend === 1 ? target.pocketed : source.pocketed;
      if (pocketed) this.transform.makeScale(0, 0, 0);
      else this.transform.makeTranslation(x * POOL.scale, POOL.height + radius + y * POOL.scale, z * POOL.scale);
      this.balls.setMatrixAt(id, this.transform);
      if (id > 8) this.stripes.setMatrixAt(id - 9, this.transform);
    }
    this.balls.instanceMatrix.needsUpdate = this.stripes.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.guide.dispose();
    for (const child of this.root.children) {
      if (!(child instanceof THREE.Mesh)) continue;
      child.geometry.dispose();
      child.material.dispose();
      if (child instanceof THREE.InstancedMesh) child.dispose();
    }
  }
}
