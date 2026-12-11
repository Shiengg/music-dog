import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { POOL, POOL_COLORS, POOL_POCKETS, rackPool, type PoolState } from '../../shared/pool';
import type { Box } from './colliders';

const width = (POOL.halfX + POOL.rail) * 2 * POOL.scale;
const depth = (POOL.halfZ + POOL.rail) * 2 * POOL.scale;
const radius = POOL.radius * POOL.scale;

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
  private readonly balls = new THREE.InstancedMesh(
    new THREE.SphereGeometry(radius, 12, 8), new THREE.MeshStandardMaterial({ roughness: 0.36 }), 16,
  );
  private readonly stripes = new THREE.InstancedMesh(
    new THREE.SphereGeometry(radius * 1.01, 12, 4, 0, Math.PI * 2, Math.PI * 0.35, Math.PI * 0.3),
    new THREE.MeshStandardMaterial({ roughness: 0.36 }), 7,
  );
  private readonly transform = new THREE.Matrix4();
  private readonly poses = rackPool().sort((a, b) => a.id - b.id);
  private targets = this.poses.map((ball) => ({ ...ball }));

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
      this.balls, this.stripes,
    );
    for (let id = 0; id < 16; id++) {
      this.balls.setColorAt(id, new THREE.Color(id > 8 ? POOL_COLORS[0] : POOL_COLORS[id]));
      if (id > 8) this.stripes.setColorAt(id - 9, new THREE.Color(POOL_COLORS[id]));
    }
    this.balls.frustumCulled = this.stripes.frustumCulled = false;
    this.balls.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.stripes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.update(1);
  }

  setState(state: PoolState | null): void {
    this.targets = [...(state?.balls ?? rackPool())].sort((a, b) => a.id - b.id);
    if (state?.phase !== 'rolling') this.update(1);
  }

  update(blend: number): void {
    let changed = blend === 1;
    for (const pose of this.poses) {
      const target = this.targets[pose.id];
      if (pose.pocketed === target.pocketed && Math.hypot(pose.x - target.x, pose.z - target.z) < 0.0001 && blend !== 1) continue;
      pose.x += (target.x - pose.x) * blend;
      pose.z += (target.z - pose.z) * blend;
      pose.pocketed = target.pocketed;
      this.transform.makeTranslation(pose.x * POOL.scale, pose.pocketed ? -2 : POOL.height + radius, pose.z * POOL.scale);
      this.balls.setMatrixAt(pose.id, this.transform);
      if (pose.id > 8) this.stripes.setMatrixAt(pose.id - 9, this.transform);
      changed = true;
    }
    if (changed) this.balls.instanceMatrix.needsUpdate = this.stripes.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const child of this.root.children) {
      const mesh = child as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
      mesh.geometry.dispose();
      mesh.material.dispose();
      if (mesh instanceof THREE.InstancedMesh) mesh.dispose();
    }
  }
}
