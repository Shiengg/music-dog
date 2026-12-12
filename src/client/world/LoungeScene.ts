import * as THREE from 'three';
import { ROOM, WATCH_SOFAS } from '../../shared/protocol';
import type { Seat } from '../entities/AvatarManager';
import type { Box } from './colliders';

/** The widescreen display on the back wall. */
export const SCREEN = { x: 0, y: 12.6, z: ROOM.minZ + 0.22, width: 34, height: 19.125 };
const TV = { y: 2.65, z: ROOM.minZ + 1.15, width: 4.8, height: 2.7 };
export const WATCH_SCREENS = {
  left: { ...TV, x: WATCH_SOFAS.left.x },
  right: { ...TV, x: WATCH_SOFAS.right.x },
};

export type LoungeBuild = {
  root: THREE.Group;
  /** Floor-level obstacles (the stage block included). */
  colliders: Box[];
  /** Obstacles for people standing on the stage. */
  stageColliders: Box[];
  seats: Seat[];
  /** Materials that follow the current track's accent colour. */
  accent: {
    leds: THREE.MeshStandardMaterial[];
    /** Fake stage light pools; `userData` holds each one's `hueOffset` and base `opacity`. */
    pools: THREE.MeshBasicMaterial[];
  };
  bakedShading: THREE.Mesh;
  update(elapsed: number): void;
};

/** Material name of the additive pools that stand in for the stage lights. */
export const TRACK_POOL = 'track-pool';

export type LoungeLayout = Pick<LoungeBuild, 'colliders' | 'stageColliders' | 'seats'>;

/** Restore the moving parts and shared materials from the prepared scene. */
export function connectLounge(root: THREE.Group, layout: LoungeLayout): LoungeBuild {
  const records: THREE.Object3D[] = [];
  const leds = new Set<THREE.MeshStandardMaterial>();
  const pools = new Set<THREE.MeshBasicMaterial>();
  root.traverse((object) => {
    if (typeof object.userData.spinSpeed === 'number') records.push(object);
    else if (object.matrixAutoUpdate) {
      object.updateMatrix();
      object.matrixAutoUpdate = false;
    }
    if (object instanceof THREE.Mesh && object.material.name === 'track-led') leds.add(object.material);
    if (object instanceof THREE.Mesh && object.material.name === TRACK_POOL) pools.add(object.material);
  });
  const bakedShading = root.getObjectByName('floor-contact-shading');
  if (!(bakedShading instanceof THREE.Mesh) || !pools.size || !leds.size) {
    throw new Error('Incomplete lounge scene');
  }
  return {
    root, ...layout, bakedShading,
    accent: { leds: [...leds], pools: [...pools] },
    update(t) {
      for (const record of records) record.rotation.y = t * record.userData.spinSpeed;
    },
  };
}
