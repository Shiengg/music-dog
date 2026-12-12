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
  /** Coloured lights + materials that follow the current track's accent colour. */
  accent: {
    spots: THREE.SpotLight[];
    leds: THREE.MeshStandardMaterial[];
    wash: THREE.PointLight;
  };
  bakedShading: THREE.Mesh;
  update(elapsed: number): void;
};

export type LoungeLayout = Pick<LoungeBuild, 'colliders' | 'stageColliders' | 'seats'>;

/** Restore the moving parts and shared materials from the prepared scene. */
export function connectLounge(root: THREE.Group, layout: LoungeLayout): LoungeBuild {
  const records: THREE.Object3D[] = [];
  const spots: THREE.SpotLight[] = [];
  const leds = new Set<THREE.MeshStandardMaterial>();
  root.traverse((object) => {
    if (typeof object.userData.spinSpeed === 'number') records.push(object);
    else if (object.matrixAutoUpdate) {
      object.updateMatrix();
      object.matrixAutoUpdate = false;
    }
    if (object instanceof THREE.SpotLight && object.name === 'track-spot') spots.push(object);
    if (object instanceof THREE.Mesh && object.material.name === 'track-led') leds.add(object.material);
  });
  const wash = root.getObjectByName('track-wash');
  const bakedShading = root.getObjectByName('floor-contact-shading');
  if (!(wash instanceof THREE.PointLight) || !(bakedShading instanceof THREE.Mesh) || spots.length !== 2 || !leds.size) {
    throw new Error('Incomplete lounge scene');
  }
  return {
    root, ...layout, bakedShading,
    accent: { spots, leds: [...leds], wash },
    update(t) {
      for (const record of records) record.rotation.y = t * record.userData.spinSpeed;
    },
  };
}
