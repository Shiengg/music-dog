import * as THREE from 'three';
import type { DrinkId } from '../../shared/protocol';

/**
 * Hand-sized drinks (a chibi hand is ~0.09 units across). Built once per kind and cloned;
 * the cup's origin is where the hand grips it.
 */
const mats = {
  glass: new THREE.MeshStandardMaterial({ color: '#f3b23a', roughness: 0.15, metalness: 0, transparent: true, opacity: 0.88, emissive: '#5a3300', emissiveIntensity: 0.35 }),
  foam: new THREE.MeshStandardMaterial({ color: '#fffaf0', roughness: 0.9 }),
  handle: new THREE.MeshStandardMaterial({ color: '#ffe2a8', roughness: 0.2, transparent: true, opacity: 0.8 }),
  tea: new THREE.MeshStandardMaterial({ color: '#c79a6b', roughness: 0.5 }),
  lid: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.1, transparent: true, opacity: 0.55 }),
  straw: new THREE.MeshStandardMaterial({ color: '#ff4fa3', roughness: 0.4 }),
  pearl: new THREE.MeshStandardMaterial({ color: '#2a1608', roughness: 0.3 }),
  paper: new THREE.MeshStandardMaterial({ color: '#f7f1e8', roughness: 0.85 }),
  sleeve: new THREE.MeshStandardMaterial({ color: '#8a5a33', roughness: 0.9 }),
  cream: new THREE.MeshStandardMaterial({ color: '#e9d3b4', roughness: 0.7 }),
  can: new THREE.MeshStandardMaterial({ color: '#e0242f', roughness: 0.3, metalness: 0.6 }),
  canTop: new THREE.MeshStandardMaterial({ color: '#d9dde3', roughness: 0.25, metalness: 0.9 }),
};

function mesh(g: THREE.BufferGeometry, m: THREE.Material, y = 0): THREE.Mesh {
  const o = new THREE.Mesh(g, m);
  o.position.y = y;
  o.castShadow = true;
  return o;
}

function beer(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.075, 0.07, 0.19, 18), mats.glass, 0.02));
  g.add(mesh(new THREE.CylinderGeometry(0.08, 0.077, 0.045, 18), mats.foam, 0.13));
  for (let i = 0; i < 5; i++) {
    const b = mesh(new THREE.SphereGeometry(0.03, 8, 6), mats.foam, 0.155);
    b.position.x = Math.cos(i * 1.3) * 0.045;
    b.position.z = Math.sin(i * 1.3) * 0.045;
    g.add(b);
  }
  const handle = mesh(new THREE.TorusGeometry(0.045, 0.013, 8, 16, Math.PI), mats.handle, 0.03);
  handle.rotation.z = -Math.PI / 2;
  handle.position.x = 0.075;
  g.add(handle);
  return g;
}

function milkTea(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.078, 0.06, 0.22, 18), mats.tea, 0.03));
  for (let i = 0; i < 6; i++) {
    const p = mesh(new THREE.SphereGeometry(0.018, 8, 6), mats.pearl, -0.06);
    p.position.x = Math.cos(i) * 0.05;
    p.position.z = Math.sin(i) * 0.05;
    g.add(p);
  }
  const lid = mesh(new THREE.SphereGeometry(0.08, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), mats.lid, 0.14);
  lid.scale.y = 0.45;
  g.add(lid);
  const straw = mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.26, 8), mats.straw, 0.2);
  straw.rotation.z = 0.18;
  g.add(straw);
  return g;
}

function coffee(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.068, 0.052, 0.18, 18), mats.paper, 0.02));
  g.add(mesh(new THREE.CylinderGeometry(0.066, 0.06, 0.07, 18), mats.sleeve, 0.02));
  // salted cream foam on top
  const cream = mesh(new THREE.SphereGeometry(0.066, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), mats.cream, 0.11);
  cream.scale.y = 0.5;
  g.add(cream);
  return g;
}

function soda(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.17, 18), mats.can, 0.02));
  g.add(mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.015, 18), mats.canTop, 0.112));
  g.add(mesh(new THREE.CylinderGeometry(0.052, 0.05, 0.012, 18), mats.canTop, -0.07));
  return g;
}

const builders: Record<DrinkId, () => THREE.Group> = { beer, milktea: milkTea, coffee, soda };
const cache = new Map<DrinkId, THREE.Group>();

export function buildDrink(id: DrinkId): THREE.Group {
  let proto = cache.get(id);
  if (!proto) {
    proto = builders[id]();
    cache.set(id, proto);
  }
  return proto.clone();
}

/** Colour of the splash when it hits the floor. */
export const DRINK_COLOR: Record<DrinkId, string> = {
  beer: '#ffc23d',
  milktea: '#d2a679',
  coffee: '#7a4a2a',
  soda: '#ff3b47',
};
