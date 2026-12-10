import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AvatarBack, AvatarFace, AvatarHat, AvatarNeck } from '../../shared/protocol';

/**
 * Procedural avatar accessories.
 *
 * Head items (hat, face) are built in the "head frame": origin at the head centre,
 * head radii ≈ (0.50, 0.46, 0.48), eyes at (±0.16, 0.04, 0.41), nose at (0, -0.07, 0.5).
 * Neck/back items are built in the rig frame: feet at y=0, neck ≈ y 1.08, chest front z ≈ 0.28,
 * back z ≈ -0.28, arms hang from (±0.36, 1.0).
 */
export type Accessory = {
  object: THREE.Object3D;
  /** Per-frame motion (wings flap, cape sways...). `walk` is 0..1. */
  update?: (t: number, walk: number) => void;
};

export type Palette = { base: THREE.Color; accent: THREE.Color };

type V3 = [number, number, number];

const std = (color: THREE.ColorRepresentation, o: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...o });
const glow = (color: THREE.ColorRepresentation, intensity = 0.8) =>
  new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.35 });
const goldMat = () => std('#ffcc4d', { roughness: 0.25, metalness: 1 });

function put(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  pos: V3 = [0, 0, 0],
  rot: V3 = [0, 0, 0],
  scale: V3 = [1, 1, 1],
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(...pos);
  m.rotation.set(...rot);
  m.scale.set(...scale);
  parent.add(m);
  return m;
}

/** Merge a group's direct mesh children by material so a detailed item costs ~1 draw call per material. */
function bake(group: THREE.Group): THREE.Group {
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  for (const child of [...group.children]) {
    const m = child as THREE.Mesh;
    if (!m.isMesh) continue;
    m.updateMatrix();
    let g = m.geometry.clone().applyMatrix4(m.matrix);
    if (g.index) g = g.toNonIndexed();
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    const list = byMat.get(m.material as THREE.Material) ?? [];
    list.push(g);
    byMat.set(m.material as THREE.Material, list);
    m.geometry.dispose();
    group.remove(m);
  }
  for (const [mat, geos] of byMat) {
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos);
    if (geos.length > 1) geos.forEach((g) => g.dispose());
    if (merged) group.add(new THREE.Mesh(merged, mat));
  }
  return group;
}

function heartShape(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(0, -0.1);
  s.bezierCurveTo(-0.02, -0.08, -0.13, -0.02, -0.13, 0.04);
  s.bezierCurveTo(-0.13, 0.1, -0.06, 0.12, 0, 0.065);
  s.bezierCurveTo(0.06, 0.12, 0.13, 0.1, 0.13, 0.04);
  s.bezierCurveTo(0.13, -0.02, 0.02, -0.08, 0, -0.1);
  return s;
}

function starShape(outer = 0.13, inner = 0.055): THREE.Shape {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? inner : outer;
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  s.closePath();
  return s;
}

const extrude = (shape: THREE.Shape, depth = 0.03) =>
  new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2 }).center();

/** Small five-petal flower facing +z. */
function flower(parent: THREE.Object3D, petalMat: THREE.Material, centerMat: THREE.Material, size = 1): void {
  const petal = new THREE.SphereGeometry(0.045 * size, 10, 8);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    put(parent, petal, petalMat, [Math.cos(a) * 0.045 * size, Math.sin(a) * 0.045 * size, 0], [0, 0, a], [1.25, 0.8, 0.45]);
  }
  put(parent, new THREE.SphereGeometry(0.03 * size, 10, 8), centerMat, [0, 0, 0.012 * size], [0, 0, 0], [1, 1, 0.6]);
}

/** Flower clusters are built in their own group, then reparented with their transform baked in. */
function flowerAt(target: THREE.Group, petalMat: THREE.Material, centerMat: THREE.Material, pos: V3, rotY: number, size = 1): void {
  const f = new THREE.Group();
  flower(f, petalMat, centerMat, size);
  f.position.set(...pos);
  f.rotation.y = rotY;
  f.updateMatrix();
  for (const c of [...f.children]) {
    const m = c as THREE.Mesh;
    m.updateMatrix();
    m.applyMatrix4(f.matrix);
    target.add(m);
  }
}

// ---------------------------------------------------------------------------- hats

export function buildHat(kind: AvatarHat, { accent }: Palette): Accessory | null {
  const g = new THREE.Group();
  let update: Accessory['update'];
  switch (kind) {
    case 'none':
      return null;
    case 'beanie': {
      const mat = std(accent, { roughness: 0.95 });
      put(g, new THREE.SphereGeometry(0.5, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2), mat, [0, 0.12, 0], [0, 0, 0], [1.04, 0.85, 1.02]);
      put(g, new THREE.TorusGeometry(0.47, 0.07, 10, 32), mat, [0, 0.14, 0], [Math.PI / 2, 0, 0]);
      put(g, new THREE.SphereGeometry(0.12, 14, 10), std('#fff8f0', { roughness: 1 }), [0, 0.58, 0]);
      break;
    }
    case 'cap': {
      const mat = std(accent, { roughness: 0.7 });
      put(g, new THREE.SphereGeometry(0.5, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2), mat, [0, 0.14, 0], [0, 0, 0], [1.02, 0.7, 1.02]);
      put(g, new THREE.CylinderGeometry(0.34, 0.34, 0.04, 24, 1, false, -Math.PI / 2, Math.PI), mat, [0, 0.16, 0.38], [0, 0, 0], [1, 1, 1.1]);
      put(g, new THREE.SphereGeometry(0.05, 10, 8), mat, [0, 0.5, 0]);
      break;
    }
    case 'headphones': {
      const black = std('#1d1b22', { roughness: 0.4, metalness: 0.3 });
      put(g, new THREE.TorusGeometry(0.52, 0.045, 10, 32, Math.PI), black, [0, 0.02, 0]);
      const cup = new THREE.CylinderGeometry(0.17, 0.17, 0.14, 20);
      const pad = new THREE.CylinderGeometry(0.12, 0.12, 0.02, 20);
      const padMat = glow(accent, 0.6);
      for (const sx of [-1, 1]) {
        put(g, cup, black, [sx * 0.5, 0, 0], [0, 0, Math.PI / 2]);
        put(g, pad, padMat, [sx * 0.58, 0, 0], [0, 0, Math.PI / 2]);
      }
      break;
    }
    case 'crown': {
      const gold = goldMat();
      const gem = glow('#ff3d7f');
      put(g, new THREE.CylinderGeometry(0.27, 0.25, 0.16, 24, 1, true), gold, [0, 0.48, 0]);
      const spike = new THREE.ConeGeometry(0.06, 0.16, 6);
      const jewel = new THREE.SphereGeometry(0.035, 8, 6);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        put(g, spike, gold, [Math.sin(a) * 0.25, 0.63, Math.cos(a) * 0.25]);
        put(g, jewel, gem, [Math.sin(a) * 0.27, 0.48, Math.cos(a) * 0.27]);
      }
      break;
    }
    case 'bucket': {
      const mat = std(new THREE.Color(accent).lerp(new THREE.Color('#f3e6c8'), 0.45), { roughness: 0.95, side: THREE.DoubleSide });
      put(g, new THREE.CylinderGeometry(0.4, 0.5, 0.3, 28), mat, [0, 0.33, 0]);
      put(g, new THREE.CylinderGeometry(0.56, 0.76, 0.13, 32, 1, true), mat, [0, 0.13, 0]);
      put(g, new THREE.TorusGeometry(0.47, 0.022, 6, 32), std('#3b2a40', { roughness: 0.9 }), [0, 0.24, 0], [Math.PI / 2, 0, 0], [1, 1, 1]);
      g.rotation.x = -0.08;
      break;
    }
    case 'cowboy': {
      const leather = std('#9c6236', { roughness: 0.85, side: THREE.DoubleSide });
      put(g, new THREE.CylinderGeometry(0.33, 0.42, 0.36, 24), leather, [0, 0.42, 0], [0, 0, 0], [1, 1, 0.85]);
      put(g, new THREE.SphereGeometry(0.33, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2), leather, [0, 0.6, 0], [0, 0, 0], [1, 0.25, 0.85]);
      const pts: THREE.Vector2[] = [];
      for (let i = 8; i >= 0; i--) {
        const r = 0.38 + (i / 8) * 0.36;
        pts.push(new THREE.Vector2(r, Math.pow(i / 8, 2.2) * 0.14));
      }
      put(g, new THREE.LatheGeometry(pts, 36), std('#b0743f', { roughness: 0.8, side: THREE.DoubleSide }), [0, 0.24, 0], [0, 0, 0], [1, 1, 0.82]);
      put(g, new THREE.TorusGeometry(0.4, 0.03, 6, 32), std('#2b1b14', { roughness: 0.6 }), [0, 0.29, 0], [Math.PI / 2, 0, 0], [1, 0.85, 1]);
      g.rotation.x = -0.06;
      break;
    }
    case 'tophat': {
      const satin = std('#1b1820', { roughness: 0.35, metalness: 0.2 });
      put(g, new THREE.CylinderGeometry(0.29, 0.3, 0.56, 28), satin, [0, 0.63, 0]);
      put(g, new THREE.CylinderGeometry(0.5, 0.5, 0.03, 32), satin, [0, 0.36, 0], [0, 0, 0], [1, 1, 0.9]);
      put(g, new THREE.CylinderGeometry(0.305, 0.305, 0.1, 28, 1, true), glow(accent, 0.35), [0, 0.43, 0]);
      g.rotation.set(-0.05, 0, -0.12);
      break;
    }
    case 'party': {
      const cone = std(accent, { roughness: 0.5 });
      const white = std('#ffffff', { roughness: 0.6 });
      put(g, new THREE.ConeGeometry(0.24, 0.6, 24), cone, [0, 0.68, 0]);
      for (const h of [0.12, 0.27, 0.42]) {
        put(g, new THREE.TorusGeometry(0.24 * (1 - h / 0.6) + 0.004, 0.018, 6, 24), white, [0, 0.38 + h, 0], [Math.PI / 2, 0, 0]);
      }
      put(g, new THREE.SphereGeometry(0.08, 12, 10), std('#ffe66d', { roughness: 1 }), [0, 0.99, 0]);
      g.position.x = -0.06;
      g.rotation.z = 0.22;
      break;
    }
    case 'santa': {
      const red = std('#d62839', { roughness: 0.9 });
      const fur = std('#fbf8f2', { roughness: 1 });
      put(g, new THREE.CylinderGeometry(0.13, 0.44, 0.42, 24), red, [0, 0.4, 0]);
      put(g, new THREE.ConeGeometry(0.13, 0.34, 18), red, [0.16, 0.66, 0], [0, 0, -1.0]);
      put(g, new THREE.TorusGeometry(0.44, 0.085, 12, 32), fur, [0, 0.2, 0], [Math.PI / 2, 0, 0]);
      put(g, new THREE.SphereGeometry(0.1, 14, 10), fur, [0.31, 0.76, 0]);
      break;
    }
    case 'halo': {
      const ring = put(g, new THREE.TorusGeometry(0.3, 0.035, 12, 40), glow('#fff1a8', 1.6), [0, 0.78, 0], [Math.PI / 2, 0, 0]);
      ring.userData.noGround = true;
      update = (t) => {
        ring.position.y = 0.78 + Math.sin(t * 2) * 0.035;
        ring.rotation.z = t * 0.6;
      };
      break;
    }
    case 'flowers': {
      put(g, new THREE.TorusGeometry(0.43, 0.022, 6, 40), std('#4f9d5a', { roughness: 0.8 }), [0, 0.27, 0], [Math.PI / 2, 0, 0], [1, 1, 1]);
      const petals = ['#ff8fb1', '#ffffff', '#c7a6ff', '#ffb38a'].map((c) => std(c, { roughness: 0.8 }));
      const center = std('#ffd23f', { roughness: 0.7 });
      const leaf = std('#5bb56a', { roughness: 0.8 });
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2;
        flowerAt(g, petals[i % petals.length], center, [Math.sin(a) * 0.44, 0.29, Math.cos(a) * 0.44], a, i % 3 === 0 ? 1.25 : 1);
        put(g, new THREE.SphereGeometry(0.04, 8, 6), leaf, [Math.sin(a + 0.35) * 0.45, 0.25, Math.cos(a + 0.35) * 0.45], [0, a, 0.6], [1.4, 0.5, 0.5]);
      }
      break;
    }
    case 'horns': {
      const red = std('#e0343f', { roughness: 0.3, metalness: 0.1 });
      for (const sx of [-1, 1]) {
        put(g, new THREE.ConeGeometry(0.095, 0.26, 14), red, [sx * 0.19, 0.49, 0.1], [0.15, 0, -sx * 0.4]);
        put(g, new THREE.ConeGeometry(0.055, 0.16, 10), red, [sx * 0.29, 0.65, 0.12], [0.2, 0, -sx * 0.95]);
      }
      break;
    }
    case 'bow': {
      const mat = std('#ff4f8b', { roughness: 0.55 });
      const dot = std('#ffffff', { roughness: 0.7 });
      const loop = new THREE.SphereGeometry(0.14, 16, 12);
      for (const sx of [-1, 1]) {
        put(g, loop, mat, [sx * 0.15, 0, 0], [0, 0, sx * 0.3], [1.3, 0.85, 0.5]);
        put(g, new THREE.SphereGeometry(0.025, 8, 6), dot, [sx * 0.17, 0.03, 0.07]);
        put(g, new THREE.SphereGeometry(0.02, 8, 6), dot, [sx * 0.1, -0.05, 0.07]);
      }
      put(g, new THREE.SphereGeometry(0.065, 12, 10), mat, [0, 0, 0.02]);
      g.position.set(0.17, 0.42, 0.12);
      g.rotation.set(-0.35, 0, -0.45);
      break;
    }
  }
  const animated = g.children.filter((c) => c.userData.noGround);
  animated.forEach((c) => g.remove(c));
  bake(g);
  animated.forEach((c) => g.add(c));
  return { object: g, update };
}

// ---------------------------------------------------------------------------- face

export function buildFace(kind: AvatarFace, { accent }: Palette): Accessory | null {
  const g = new THREE.Group();
  const lens = (mat: THREE.Material, geo: THREE.BufferGeometry, scale: V3 = [1, 1, 1]) => {
    for (const sx of [-1, 1]) put(g, geo, mat, [sx * 0.165, 0.045, 0.5], [0, sx * 0.28, 0], scale);
  };
  const bridge = (mat: THREE.Material, y = 0.07) => put(g, new THREE.BoxGeometry(0.1, 0.022, 0.022), mat, [0, y, 0.53]);
  switch (kind) {
    case 'none':
      return null;
    case 'sunglasses': {
      const frame = std('#141218', { roughness: 0.25, metalness: 0.4 });
      const glass = std('#1a1622', { roughness: 0.05, metalness: 0.8 });
      lens(frame, new THREE.CylinderGeometry(0.12, 0.12, 0.025, 28).rotateX(Math.PI / 2), [1.25, 0.85, 1]);
      for (const sx of [-1, 1]) {
        put(g, new THREE.CylinderGeometry(0.105, 0.105, 0.02, 28).rotateX(Math.PI / 2), glass, [sx * 0.165, 0.045, 0.507], [0, sx * 0.28, 0], [1.25, 0.82, 1]);
      }
      bridge(frame);
      break;
    }
    case 'round': {
      const gold = goldMat();
      const tint = new THREE.MeshStandardMaterial({ color: '#bfe8ff', transparent: true, opacity: 0.28, roughness: 0.05, depthWrite: false });
      lens(gold, new THREE.TorusGeometry(0.1, 0.014, 8, 28));
      lens(tint, new THREE.CircleGeometry(0.1, 24));
      put(g, new THREE.TorusGeometry(0.045, 0.012, 6, 12, Math.PI), gold, [0, 0.05, 0.52]);
      break;
    }
    case 'hearts': {
      const mat = std('#ff3d7f', { roughness: 0.2, emissive: '#ff3d7f', emissiveIntensity: 0.25 });
      lens(mat, extrude(heartShape()), [1.05, 1.05, 1]);
      bridge(mat, 0.06);
      break;
    }
    case 'stars': {
      const mat = std('#ffd23f', { roughness: 0.25, metalness: 0.3, emissive: '#ffb000', emissiveIntensity: 0.25 });
      lens(mat, extrude(starShape()));
      bridge(mat, 0.06);
      break;
    }
    case 'goggles': {
      const strap = std(accent, { roughness: 0.8 });
      const frame = std('#f4f1f8', { roughness: 0.4 });
      const visor = new THREE.MeshStandardMaterial({
        color: '#ff9a3c',
        emissive: '#ff4f8b',
        emissiveIntensity: 0.35,
        metalness: 0.6,
        roughness: 0.08,
        side: THREE.DoubleSide,
      });
      put(g, new THREE.TorusGeometry(0.505, 0.03, 8, 40), strap, [0, 0.07, 0], [Math.PI / 2, 0, 0], [1, 0.96, 1]);
      put(g, new THREE.CylinderGeometry(0.52, 0.52, 0.25, 36, 1, true, -0.8, 1.6), frame, [0, 0.06, 0], [0, 0, 0], [1, 1, 0.97]);
      put(g, new THREE.CylinderGeometry(0.535, 0.535, 0.19, 36, 1, true, -0.72, 1.44), visor, [0, 0.06, 0], [0, 0, 0], [1, 1, 0.97]);
      break;
    }
    case 'mustache': {
      const hair = std('#3a2418', { roughness: 0.9 });
      for (const sx of [-1, 1]) {
        put(g, new THREE.SphereGeometry(0.09, 14, 10), hair, [sx * 0.095, -0.125, 0.51], [0, sx * 0.3, -sx * 0.22], [1.5, 0.55, 0.6]);
        put(g, new THREE.TorusGeometry(0.042, 0.018, 6, 12, Math.PI * 1.2), hair, [sx * 0.215, -0.1, 0.48], [0, sx * 0.55, sx > 0 ? -0.6 : Math.PI + 0.6]);
      }
      break;
    }
  }
  bake(g);
  return { object: g };
}

// ---------------------------------------------------------------------------- neck

export function buildNeck(kind: AvatarNeck, { accent }: Palette): Accessory | null {
  const g = new THREE.Group();
  let update: Accessory['update'];
  const collar = (mat: THREE.Material, tube = 0.06, y = 1.09) =>
    put(g, new THREE.TorusGeometry(0.29, tube, 10, 32), mat, [0, y, 0.0], [Math.PI / 2 + 0.12, 0, 0], [1, 0.92, 1]);
  switch (kind) {
    case 'none':
      return null;
    case 'scarf': {
      const knit = std(accent, { roughness: 1 });
      const stripe = std('#fff8f0', { roughness: 1 });
      collar(knit, 0.09);
      const tail = new THREE.Group();
      tail.position.set(0.13, 1.06, 0.3);
      put(tail, new THREE.BoxGeometry(0.15, 0.4, 0.06), knit, [0, -0.2, 0]);
      for (const y of [-0.22, -0.3]) put(tail, new THREE.BoxGeometry(0.152, 0.03, 0.062), stripe, [0, y, 0]);
      for (let i = 0; i < 4; i++) put(tail, new THREE.BoxGeometry(0.02, 0.06, 0.02), knit, [-0.055 + i * 0.037, -0.43, 0]);
      bake(tail);
      g.add(tail);
      update = (t, walk) => {
        tail.rotation.x = -0.18 - walk * 0.45 - Math.sin(t * 2.2) * 0.03;
        tail.rotation.z = 0.12 + Math.sin(t * 6) * 0.05 * walk;
      };
      break;
    }
    case 'chain': {
      const gold = goldMat();
      put(g, new THREE.TorusGeometry(0.31, 0.024, 8, 40), gold, [0, 1.03, 0.02], [Math.PI / 2 + 0.45, 0, 0]);
      put(g, new THREE.CylinderGeometry(0.075, 0.075, 0.025, 24).rotateX(Math.PI / 2), gold, [0, 0.87, 0.33], [-0.2, 0, 0]);
      put(g, new THREE.OctahedronGeometry(0.04), glow('#5ee6ff', 0.9), [0, 0.87, 0.35], [-0.2, 0, 0], [1, 1, 0.5]);
      break;
    }
    case 'bowtie': {
      const mat = std(accent, { roughness: 0.45 });
      for (const sx of [-1, 1]) put(g, new THREE.ConeGeometry(0.07, 0.15, 4), mat, [sx * 0.075, 1.04, 0.29], [0, 0, (sx * Math.PI) / 2], [1, 1, 0.45]);
      put(g, new THREE.SphereGeometry(0.04, 10, 8), mat, [0, 1.04, 0.3]);
      break;
    }
    case 'tie': {
      const mat = std('#d7263d', { roughness: 0.5 });
      const s = new THREE.Shape();
      s.moveTo(-0.04, 0);
      s.lineTo(0.04, 0);
      s.lineTo(0.075, -0.34);
      s.lineTo(0, -0.43);
      s.lineTo(-0.075, -0.34);
      s.closePath();
      const tieGeo = new THREE.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: false });
      put(g, tieGeo, mat, [0, 1.0, 0.3], [-0.06, 0, 0]);
      put(g, new THREE.BoxGeometry(0.09, 0.07, 0.05), mat, [0, 1.03, 0.29]);
      collar(std('#fbf8f2', { roughness: 0.7 }), 0.035, 1.08);
      break;
    }
    case 'bandana': {
      const red = std('#d7263d', { roughness: 0.85 });
      const dot = std('#ffffff', { roughness: 0.8 });
      collar(red, 0.05);
      const s = new THREE.Shape();
      s.moveTo(-0.22, 0);
      s.lineTo(0.22, 0);
      s.lineTo(0, -0.27);
      s.closePath();
      put(g, new THREE.ExtrudeGeometry(s, { depth: 0.025, bevelEnabled: false }), red, [0, 1.07, 0.26], [-0.28, 0, 0]);
      for (const [x, y] of [
        [-0.1, -0.05],
        [0.1, -0.05],
        [0, -0.13],
        [0, -0.04],
      ]) {
        put(g, new THREE.CircleGeometry(0.016, 10), dot, [x, 1.07 + y * 0.96, 0.297 - y * 0.27]);
      }
      break;
    }
    case 'lei': {
      const colors = ['#ff6b9d', '#ffd23f', '#ffffff', '#ff9a3c', '#b388ff'].map((c) => std(c, { roughness: 0.8, flatShading: true }));
      const bloom = new THREE.IcosahedronGeometry(0.06, 0);
      const n = 16;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const front = Math.max(0, Math.cos(a));
        put(g, bloom, colors[i % colors.length], [Math.sin(a) * 0.31, 1.07 - front * 0.12, Math.cos(a) * 0.29 + 0.01], [a, a * 2, 0]);
      }
      break;
    }
  }
  bake(g);
  return { object: g, update };
}

// ---------------------------------------------------------------------------- back

export function buildBack(kind: AvatarBack, { accent }: Palette): Accessory | null {
  const g = new THREE.Group();
  let update: Accessory['update'];
  switch (kind) {
    case 'none':
    case 'balloon': // lives in the avatar root (see buildBalloon), not on the rig
      return null;
    case 'backpack': {
      const mat = std(accent, { roughness: 0.8 });
      const dark = std(new THREE.Color(accent).multiplyScalar(0.55), { roughness: 0.8 });
      put(g, new RoundedBoxGeometry(0.46, 0.5, 0.2, 3, 0.08), mat, [0, 0.82, -0.38]);
      put(g, new RoundedBoxGeometry(0.32, 0.2, 0.08, 2, 0.04), dark, [0, 0.7, -0.5]);
      put(g, new THREE.BoxGeometry(0.34, 0.02, 0.02), std('#f4f1f8', { roughness: 0.4 }), [0, 0.79, -0.54]);
      for (const sx of [-1, 1]) {
        put(g, new THREE.BoxGeometry(0.06, 0.42, 0.03), dark, [sx * 0.17, 0.86, 0.255], [-0.15, 0, 0]);
        put(g, new THREE.TorusGeometry(0.17, 0.025, 6, 16, Math.PI), dark, [sx * 0.2, 1.02, -0.06], [0, Math.PI / 2, 0]);
      }
      break;
    }
    case 'wings': {
      const feather = std('#fbf7ff', { roughness: 0.7, emissive: '#ffffff', emissiveIntensity: 0.12 });
      const pivots: THREE.Group[] = [];
      for (const side of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.1, 0.98, -0.3);
        pivot.scale.x = side;
        const wing = new THREE.Group();
        for (let i = 0; i < 5; i++) {
          const len = 0.56 - i * 0.08;
          put(wing, new THREE.SphereGeometry(1, 12, 8), feather, [len * 0.5, 0.14 - i * 0.085, -i * 0.012], [0, 0, 0.42 - i * 0.14], [len * 0.5, 0.075, 0.03]);
        }
        bake(wing);
        wing.rotation.y = -0.55;
        pivot.add(wing);
        g.add(pivot);
        pivots.push(pivot);
      }
      update = (t, walk) => {
        const flap = Math.sin(t * (2.4 + walk * 5)) * (0.12 + walk * 0.22);
        pivots.forEach((p) => (p.rotation.z = flap));
      };
      return { object: g, update };
    }
    case 'cape': {
      const mat = std('#c81d3a', { roughness: 0.75, side: THREE.DoubleSide });
      const geo = new THREE.PlaneGeometry(0.6, 0.86, 6, 10);
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i) - 0.43; // top edge at y=0
        const down = -y / 0.86;
        pos.setXYZ(i, x * (0.85 + down * 0.55), y, -Math.abs(x) * 0.25 * (1 - down * 0.5) - down * 0.04);
      }
      geo.computeVertexNormals();
      const cape = new THREE.Group();
      cape.position.set(0, 1.1, -0.25);
      put(cape, geo, mat);
      g.add(cape);
      put(g, new THREE.TorusGeometry(0.29, 0.04, 8, 32), mat, [0, 1.1, 0], [Math.PI / 2 + 0.12, 0, 0], [1, 0.92, 1]);
      put(g, new THREE.SphereGeometry(0.045, 10, 8), goldMat(), [0, 1.08, 0.29]);
      update = (t, walk) => {
        cape.rotation.x = 0.14 + walk * 0.75 + Math.sin(t * 2.3) * 0.04 + Math.sin(t * 9) * 0.04 * walk;
      };
      return { object: g, update };
    }
    case 'guitar': {
      const wood = std('#d9822b', { roughness: 0.35 });
      const dark = std('#3a2418', { roughness: 0.6 });
      const gtr = new THREE.Group();
      put(gtr, new THREE.CylinderGeometry(0.2, 0.2, 0.08, 28).rotateX(Math.PI / 2), wood, [0, -0.12, 0]);
      put(gtr, new THREE.CylinderGeometry(0.15, 0.15, 0.08, 24).rotateX(Math.PI / 2), wood, [0, 0.13, 0]);
      put(gtr, new THREE.CircleGeometry(0.06, 20), std('#140f0c', { roughness: 1 }), [0, 0, -0.042], [0, Math.PI, 0]);
      put(gtr, new THREE.BoxGeometry(0.07, 0.52, 0.04), dark, [0, 0.5, 0]);
      put(gtr, new THREE.BoxGeometry(0.1, 0.14, 0.04), dark, [0, 0.82, 0]);
      bake(gtr);
      gtr.position.set(0.02, 0.82, -0.38);
      gtr.rotation.set(0.08, 0, 0.75);
      g.add(gtr);
      put(g, new THREE.BoxGeometry(0.045, 0.78, 0.02), std('#2b1b14', { roughness: 0.7 }), [0.0, 0.82, 0.27], [-0.1, 0, -0.75]);
      break;
    }
    case 'jetpack': {
      const metal = std('#c9ccd6', { roughness: 0.25, metalness: 0.9 });
      const trim = std(accent, { roughness: 0.4 });
      put(g, new RoundedBoxGeometry(0.22, 0.32, 0.08, 2, 0.03), trim, [0, 0.86, -0.32]);
      for (const sx of [-1, 1]) {
        put(g, new THREE.CylinderGeometry(0.105, 0.105, 0.4, 20), metal, [sx * 0.14, 0.86, -0.42]);
        put(g, new THREE.SphereGeometry(0.105, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), trim, [sx * 0.14, 1.06, -0.42]);
        put(g, new THREE.CylinderGeometry(0.06, 0.09, 0.08, 16), std('#2a2830', { roughness: 0.5, metalness: 0.6 }), [sx * 0.14, 0.62, -0.42]);
      }
      bake(g);
      const flames: THREE.Mesh[] = [];
      const outer = new THREE.MeshBasicMaterial({ color: '#ff7a1a', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
      const inner = new THREE.MeshBasicMaterial({ color: '#ffe680', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
      for (const sx of [-1, 1]) {
        for (const [mat, r] of [
          [outer, 0.065],
          [inner, 0.035],
        ] as const) {
          const cone = new THREE.ConeGeometry(r, 0.26, 12).translate(0, -0.13, 0).rotateX(Math.PI);
          const f = put(g, cone, mat, [sx * 0.14, 0.58, -0.42], [Math.PI, 0, 0]);
          f.userData.noGround = true;
          f.castShadow = false;
          flames.push(f);
        }
      }
      update = (t, walk) => {
        flames.forEach((f, i) => {
          const flicker = 0.75 + Math.sin(t * 31 + i * 1.7) * 0.12 + Math.sin(t * 17 + i) * 0.1;
          f.scale.set(1, flicker * (0.7 + walk * 0.8), 1);
        });
      };
      return { object: g, update };
    }
  }
  bake(g);
  return { object: g, update };
}

/** Balloon tied to the avatar: lives in the (unrotated) avatar root so it floats upright during spins and flips. */
export function buildBalloon({ accent }: Palette): Accessory {
  const g = new THREE.Group();
  const balloon = new THREE.Group();
  const mat = std(accent, { roughness: 0.15, metalness: 0.05, emissive: accent, emissiveIntensity: 0.15 });
  put(balloon, new THREE.SphereGeometry(0.27, 24, 18), mat, [0, 0, 0], [0, 0, 0], [1, 1.15, 1]);
  put(balloon, new THREE.ConeGeometry(0.05, 0.07, 10), mat, [0, -0.33, 0], [Math.PI, 0, 0]);
  put(balloon, new THREE.SphereGeometry(0.05, 10, 8), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55 }), [-0.1, 0.12, 0.2], [0, 0, 0], [1, 1.4, 0.5]);
  bake(balloon);
  balloon.traverse((o) => (o.castShadow = true));
  g.add(balloon);
  const anchor = new THREE.Vector3(0.32, 0.95, -0.05);
  const stringGeo = new THREE.BufferGeometry().setFromPoints([anchor, anchor]);
  const string = new THREE.Line(stringGeo, new THREE.LineBasicMaterial({ color: '#f4f1f8', transparent: true, opacity: 0.8 }));
  g.add(string);
  const update = (t: number, walk: number) => {
    balloon.position.set(0.95 + Math.sin(t * 1.1) * 0.06, 2.1 + Math.sin(t * 1.7) * 0.07 - walk * 0.15, -0.35 + walk * 0.25);
    balloon.rotation.z = Math.sin(t * 1.3) * 0.12 - walk * 0.2;
    const p = stringGeo.attributes.position;
    p.setXYZ(1, balloon.position.x, balloon.position.y - 0.36, balloon.position.z);
    p.needsUpdate = true;
  };
  update(0, 0);
  return { object: g, update };
}

/** Free an accessory's GPU resources (materials and geometries are always per-accessory). */
export function disposeObject(o: THREE.Object3D): void {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.geometry) return;
    m.geometry.dispose();
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    mats.forEach((mat) => mat?.dispose());
  });
}
