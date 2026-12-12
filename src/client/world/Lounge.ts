import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BAR, BAR_STOOLS, RING, ROOM, STAGE, WATCH_SOFAS } from '../../shared/protocol';
import type { Seat } from '../entities/AvatarManager';
import type { Box } from './colliders';
import { connectLounge, SCREEN, TRACK_POOL, type LoungeBuild } from './LoungeScene';
import {
  cityWindowTexture,
  fabricTexture,
  lightPoolTexture,
  neonSignTexture,
  radialTexture,
  rugTexture,
  wallTexture,
  woodFloorTexture,
} from './textures';

/** Faked floor-lamp light (see the lamps in buildLounge). */
const LAMP_POOL = { color: '#ff8a52', floorSize: 9, floorOpacity: 0.42, wallSize: 8, wallOpacity: 0.48, wallY: 2.0 } as const;
const CZ = (ROOM.minZ + ROOM.maxZ) / 2;
const W = ROOM.maxX - ROOM.minX;
const D = ROOM.maxZ - ROOM.minZ;
/** The cinema row: its centre line (z) and how many recliners. */
const CINEMA = { z: 17.5, seats: 4 } as const;

/** Additive pool of fake light on a static surface (stands in for a real light; see lightPoolTexture). */
function poolMaterial(map: THREE.Texture, color: THREE.ColorRepresentation, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    map,
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
}

export function buildLounge(): LoungeBuild {
  const root = new THREE.Group();
  root.name = 'lounge';
  const colliders: Box[] = [];
  const stageColliders: Box[] = [];
  const seats: Seat[] = [];
  const box = (x: number, z: number, hx: number, hz: number, list = colliders) =>
    list.push({ minX: x - hx, maxX: x + hx, minZ: z - hz, maxZ: z + hz });

  // ---------- materials ----------
  const wood = woodFloorTexture();
  const floorMat = new THREE.MeshStandardMaterial({
    map: wood.map,
    roughnessMap: wood.rough,
    roughness: 0.62,
    metalness: 0.0,
  });
  const wallTex = wallTexture();
  wallTex.repeat.set(8, 3);
  const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.9 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#17101d', roughness: 0.5, metalness: 0.3 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: '#22222a', roughness: 0.35, metalness: 0.8 });
  const brass = new THREE.MeshStandardMaterial({ color: '#d4a15a', roughness: 0.3, metalness: 1 });
  const stageMat = new THREE.MeshStandardMaterial({ color: '#1c1424', roughness: 0.38, metalness: 0.2 });
  const fabricNormalish = fabricTexture();
  const velvet = (color: string) =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.85, roughnessMap: fabricNormalish });
  const ledMat = new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ff4fa3', emissiveIntensity: 2.4 });
  ledMat.name = 'track-led';
  const warmGlow = new THREE.MeshStandardMaterial({ color: '#2b1a10', emissive: '#ffb56b', emissiveIntensity: 1.6 });

  // ---------- shell ----------
  // keep plank size constant as the room grows (texture tile ≈ 8.3 units)
  wood.map.repeat.set(W / 8.3, D / 8.3);
  wood.rough.repeat.set(W / 8.3, D / 8.3);
  const floor = new THREE.Mesh(new THREE.BoxGeometry(W + 0.2, 0.3, D + 0.2), floorMat);
  floor.position.set(0, -0.15, CZ);
  floor.receiveShadow = true;
  floor.name = 'floor';
  root.add(floor);

  const H = ROOM.height;
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, H, 0.3), wallMat);
  backWall.position.set(0, H / 2, ROOM.minZ - 0.15);
  const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.3, H, D + 0.6), wallMat);
  leftWall.position.set(ROOM.minX - 0.15, H / 2, CZ);
  const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.3, H, D + 0.6), wallMat);
  rightWall.position.set(ROOM.maxX + 0.15, H / 2, CZ);
  const frontWall = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, H, 0.3), wallMat);
  frontWall.position.set(0, H / 2, ROOM.maxZ + 0.15);
  for (const w of [backWall, leftWall, rightWall, frontWall]) {
    w.receiveShadow = true;
    root.add(w);
  }
  const ceiling = new THREE.Mesh(
    new THREE.BoxGeometry(W + 0.6, 0.3, D + 0.6),
    new THREE.MeshStandardMaterial({ color: '#140e1a', roughness: 0.9 }),
  );
  ceiling.position.set(0, H + 0.15, CZ);
  root.add(ceiling);
  // recessed downlights (one instanced draw call)
  const downGeo = new THREE.CircleGeometry(0.32, 20);
  downGeo.rotateX(Math.PI / 2);
  const downSpots: [number, number][] = [];
  for (let x = -28; x <= 28; x += 7) for (let z = -12; z <= 24; z += 6) downSpots.push([x, z]);
  const downlights = new THREE.InstancedMesh(downGeo, warmGlow, downSpots.length);
  downSpots.forEach(([x, z], i) => downlights.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, H - 0.01, z)));
  root.add(downlights);

  // skirting + crown trim + a mid-height neon rail on all four walls
  for (const [w, d, x, z] of [
    [W + 0.6, 0.12, 0, ROOM.minZ + 0.04],
    [0.12, D, ROOM.minX + 0.04, CZ],
    [0.12, D, ROOM.maxX - 0.04, CZ],
    [W + 0.6, 0.12, 0, ROOM.maxZ - 0.04],
  ] as const) {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(w, 0.32, d), trimMat);
    skirt.position.set(x, 0.16, z);
    root.add(skirt);
    const crown = new THREE.Mesh(new THREE.BoxGeometry(w, 0.24, d), trimMat);
    crown.position.set(x, H - 0.12, z);
    root.add(crown);
    if (z !== ROOM.minZ + 0.04) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(w === 0.12 ? 0.05 : w, 0.06, w === 0.12 ? d : 0.05), ledMat);
      rail.position.set(x, 3.4, z);
      root.add(rail);
    }
  }
  // floor edge lip so the cutaway reads as a diorama slab
  const lip = new THREE.Mesh(new THREE.BoxGeometry(W + 0.4, 0.5, D + 0.4), trimMat);
  lip.position.set(0, -0.42, CZ);
  root.add(lip);

  // acoustic panels on the back wall either side of the screen, and along the side walls (instanced)
  const panelGeo = new RoundedBoxGeometry(1.5, 1.5, 0.16, 2, 0.06);
  const panelMat = new THREE.MeshStandardMaterial({ color: '#3a2747', roughness: 1 });
  const panelMats: THREE.Matrix4[] = [];
  for (const sideX of [-1, 1]) {
    for (let col = 0; col < 6; col++) {
      for (let row = 0; row < 8; row++) {
        if ((col + row) % 3 === 2) continue;
        panelMats.push(new THREE.Matrix4().makeTranslation(sideX * (19.6 + col * 1.65), 4.4 + row * 1.65, ROOM.minZ + 0.08));
      }
    }
    // side walls: a band of panels above the neon rail
    for (let col = 0; col < 18; col++) {
      for (let row = 0; row < 2; row++) {
        if ((col + row) % 4 === 3) continue;
        const z = ROOM.minZ + 4 + col * 2.6;
        if (Math.abs(z - (sideX < 0 ? 10 : 13)) < 6.5) continue; // leave room for the windows
        const rot = new THREE.Matrix4().makeRotationY(Math.PI / 2);
        panelMats.push(new THREE.Matrix4().makeTranslation(sideX * (ROOM.maxX - 0.08), 14.5 + row * 1.65, z).multiply(rot));
      }
    }
  }
  const panels = new THREE.InstancedMesh(panelGeo, panelMat, panelMats.length);
  panelMats.forEach((mm, i) => panels.setMatrixAt(i, mm));
  panels.receiveShadow = true;
  root.add(panels);

  // dance floor rug in front of the stage
  const rug = new THREE.Mesh(
    new THREE.CircleGeometry(10, 96),
    new THREE.MeshStandardMaterial({ map: rugTexture(), roughness: 1 }),
  );
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(0, 0.012, -3);
  rug.receiveShadow = true;
  root.add(rug);

  // ---------- stage ----------
  const stageW = STAGE.maxX - STAGE.minX;
  const stageD = STAGE.maxZ - STAGE.minZ;
  const stageZ = (STAGE.minZ + STAGE.maxZ) / 2;
  const stage = new THREE.Mesh(new RoundedBoxGeometry(stageW, STAGE.height, stageD, 3, 0.1), stageMat);
  stage.position.set(0, STAGE.height / 2, stageZ);
  stage.receiveShadow = true;
  stage.castShadow = true;
  root.add(stage);
  const stageTop = new THREE.Mesh(
    new THREE.PlaneGeometry(stageW - 0.3, stageD - 0.3),
    new THREE.MeshStandardMaterial({ color: '#120c18', roughness: 0.25, metalness: 0.4 }),
  );
  stageTop.rotation.x = -Math.PI / 2;
  stageTop.position.set(0, STAGE.height + 0.002, stageZ);
  stageTop.receiveShadow = true;
  root.add(stageTop);
  // LED edge strips on the front and the sides
  for (const [y, h] of [
    [STAGE.height - 0.14, 0.1],
    [0.12, 0.05],
  ] as const) {
    const led = new THREE.Mesh(new THREE.BoxGeometry(stageW - 0.2, h, 0.05), ledMat);
    led.position.set(0, y, STAGE.maxZ + 0.01);
    root.add(led);
    for (const sx of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.05, h, stageD - 0.2), ledMat);
      side.position.set(sx * (STAGE.maxX + 0.01), y, stageZ);
      root.add(side);
    }
  }
  colliders.push({ minX: STAGE.minX, maxX: STAGE.maxX, minZ: STAGE.minZ, maxZ: STAGE.maxZ });
  // decorative stairs either side of the front (you hop up with E)
  for (const sx of [-1, 1]) {
    const cx = sx * 15;
    for (let i = 0; i < 3; i++) {
      const h = (STAGE.height * (3 - i)) / 3;
      const step = new THREE.Mesh(new RoundedBoxGeometry(3.2, h, 0.55, 2, 0.04), stageMat);
      step.position.set(cx, h / 2, STAGE.maxZ + 0.275 + i * 0.55);
      root.add(step);
      const glow = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.03, 0.03), warmGlow);
      glow.position.set(cx, h - 0.04, STAGE.maxZ + 0.55 + i * 0.55);
      root.add(glow);
    }
    box(cx, STAGE.maxZ + 0.82, 1.6, 0.84);
  }

  // speaker stacks + subs on stage
  for (const sx of [-1, 1]) {
    const spk = buildSpeaker(darkMetal);
    spk.position.set(sx * 20, STAGE.height, -20.5);
    spk.scale.setScalar(2.1);
    spk.rotation.y = -sx * 0.2;
    root.add(spk);
    box(sx * 20, -20.5, 1.6, 1.3, stageColliders);
    const sub = buildSpeaker(darkMetal);
    sub.position.set(sx * 17.4, STAGE.height, -21.6);
    sub.scale.set(1.5, 0.7, 1.5);
    root.add(sub);
    box(sx * 17.4, -21.6, 1.1, 0.9, stageColliders);
  }
  // DJ booth centred under the screen (low enough not to cover the picture)
  const booth = new THREE.Group();
  const deck = new THREE.Mesh(new RoundedBoxGeometry(4.6, 1.15, 1.4, 3, 0.08), trimMat);
  deck.position.y = 0.575;
  const deckTop = new THREE.Mesh(new RoundedBoxGeometry(4.8, 0.08, 1.6, 2, 0.03), darkMetal);
  deckTop.position.y = 1.19;
  const deckLed = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.06, 0.04), ledMat);
  deckLed.position.set(0, 0.95, 0.71);
  booth.add(deck, deckTop, deckLed);
  for (const sx of [-1, 1]) {
    const platter = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.05, 32), darkMetal);
    platter.position.set(sx * 1.4, 1.25, 0);
    const vinyl = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.02, 32), new THREE.MeshStandardMaterial({ color: '#0b0b0e', roughness: 0.2 }));
    vinyl.position.set(sx * 1.4, 1.285, 0);
    vinyl.userData.dynamic = true;
    vinyl.userData.spinSpeed = 3.5 * sx;
    booth.add(platter, vinyl);
  }
  booth.position.set(0, STAGE.height, -19.6);
  root.add(booth);
  box(0, -19.6, 2.5, 0.85, stageColliders);
  // monitor wedges + mic stand near the front edge
  for (const sx of [-1, 1]) {
    const wedge = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1.4, 3), darkMetal);
    wedge.rotation.z = Math.PI / 2;
    wedge.rotation.y = Math.PI / 2;
    wedge.position.set(sx * 5, STAGE.height + 0.25, STAGE.maxZ - 0.7);
    wedge.castShadow = true;
    root.add(wedge);
    box(sx * 5, STAGE.maxZ - 0.7, 0.75, 0.45, stageColliders);
  }
  const mic = new THREE.Group();
  const micPole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.5, 8), darkMetal);
  micPole.position.y = 0.75;
  const micBase = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.04, 20), darkMetal);
  const micHead = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 10), brass);
  micHead.position.set(0, 1.55, 0.05);
  mic.add(micPole, micBase, micHead);
  mic.position.set(-9, STAGE.height, STAGE.maxZ - 1.2);
  mic.traverse((o) => (o.castShadow = true));
  root.add(mic);
  box(-9, STAGE.maxZ - 1.2, 0.25, 0.25, stageColliders);

  // screen bezel + back glow (the display surface itself lives in StageScreen)
  const bezel = new THREE.Mesh(
    new RoundedBoxGeometry(SCREEN.width + 0.8, SCREEN.height + 0.8, 0.3, 3, 0.1),
    new THREE.MeshStandardMaterial({ color: '#0b0a0f', roughness: 0.3, metalness: 0.6 }),
  );
  bezel.position.set(SCREEN.x, SCREEN.y, SCREEN.z - 0.17);
  root.add(bezel);
  const halo = new THREE.Mesh(
    new THREE.PlaneGeometry(SCREEN.width + 6, SCREEN.height + 6),
    new THREE.MeshBasicMaterial({
      map: radialTexture('rgba(255,90,170,0.55)', 'rgba(255,90,170,0)'),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  halo.position.set(SCREEN.x, SCREEN.y, ROOM.minZ + 0.03);
  root.add(halo);

  // The stage is washed in the track's accent colour by additive light pools, not real lights: every
  // real light is evaluated by every lit pixel on screen, and the two spots plus the wash cost about a
  // third of the GPU frame. The game tints these materials each frame (see TRACK_POOL).
  const poolTex = lightPoolTexture();
  const trackPool = (w: number, h: number, hueOffset: number, opacity: number, x: number, y: number, z: number) => {
    const mat = poolMaterial(poolTex, '#ff4fa3', opacity);
    mat.name = TRACK_POOL;
    mat.userData = { hueOffset, opacity };
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(x, y, z);
    pool.renderOrder = 1;
    root.add(pool);
  };
  // The two spots: wide pools on the dance floor where they used to land.
  trackPool(26, 22, -0.08, 0.24, -3, 0.02, -2);
  trackPool(26, 22, 0.08, 0.24, 3, 0.02, -1);
  // The wash: the stage deck and the floor in front of it.
  trackPool(stageW + 6, stageD + 4, 0, 0.3, 0, STAGE.height + 0.006, stageZ);
  trackPool(30, 14, 0, 0.16, 0, 0.022, -11);

  // ---------- neon signs + windows on the walls ----------
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(9, 2.25),
    new THREE.MeshBasicMaterial({ map: neonSignTexture('chill zone', '#ff4fa3'), transparent: true, toneMapped: false }),
  );
  sign.rotation.y = Math.PI / 2;
  sign.position.set(ROOM.minX + 0.03, 8.5, -4);
  root.add(sign);
  const cityWindow = (w: number, h: number) => {
    const g = new THREE.Group();
    const frame = new THREE.Mesh(new RoundedBoxGeometry(0.24, h + 0.4, w + 0.4, 2, 0.05), trimMat);
    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: cityWindowTexture(), toneMapped: false }),
    );
    glass.rotation.y = Math.PI / 2;
    glass.position.x = 0.14;
    g.add(frame, glass);
    for (let i = 1; i < 4; i++) {
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.08, h, 0.08), trimMat);
      mullion.position.set(0.17, 0, -w / 2 + (w * i) / 4);
      g.add(mullion);
    }
    return g;
  };
  const winL = cityWindow(11, 6.5);
  winL.position.set(ROOM.minX + 0.05, 7.8, 10);
  root.add(winL);
  const winR = cityWindow(11, 6.5);
  winR.rotation.y = Math.PI;
  winR.position.set(ROOM.maxX - 0.05, 7.8, 13);
  root.add(winR);

  // front wall: entrance doors with a neon sign above
  const door = new THREE.Group();
  const doorFrame = new THREE.Mesh(new RoundedBoxGeometry(5, 5.4, 0.3, 2, 0.05), trimMat);
  doorFrame.position.y = 2.7;
  door.add(doorFrame);
  const doorMat = new THREE.MeshStandardMaterial({ color: '#3a2318', roughness: 0.55, metalness: 0.1 });
  for (const sx of [-1, 1]) {
    const leaf = new THREE.Mesh(new RoundedBoxGeometry(2.15, 5, 0.12, 2, 0.03), doorMat);
    leaf.position.set(sx * 1.12, 2.55, -0.14);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.9, 10), brass);
    handle.position.set(sx * 0.22, 2.4, -0.24);
    door.add(leaf, handle);
  }
  const doorGlow = new THREE.Mesh(new THREE.BoxGeometry(5.1, 0.07, 0.07), ledMat);
  doorGlow.position.set(0, 5.45, -0.18);
  door.add(doorGlow);
  door.position.set(0, 0, ROOM.maxZ - 0.02);
  root.add(door);
  const signFront = new THREE.Mesh(
    new THREE.PlaneGeometry(11, 2.75),
    new THREE.MeshBasicMaterial({ map: neonSignTexture('lounge', '#4ecdc4'), transparent: true, toneMapped: false }),
  );
  signFront.rotation.y = Math.PI;
  signFront.position.set(0, 9, ROOM.maxZ - 0.04);
  root.add(signFront);

  // ---------- furniture ----------
  const SEAT_Y = 0.8; // cushion top of buildSofa
  /** Sofa (+ optional coffee table) at (x,z) facing rotY; registers seats and colliders. */
  const sofa = (x: number, z: number, rotY: number, len: number, color: string, table?: [number, number]) => {
    const g = buildSofa(velvet(color), brass, len);
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    root.add(g);
    const c = Math.cos(rotY);
    const sn = Math.sin(rotY);
    const along = Math.abs(sn) > 0.7; // length runs along z
    const hl = len / 2 + 0.1;
    if (along) box(x, z, 0.82, hl);
    else if (Math.abs(c) > 0.7) box(x, z, hl, 0.82);
    else box(x, z, 1, 1); // angled armchair
    const n = Math.max(1, Math.round(len / 1.4));
    const cw = (len - 0.6) / n;
    for (let i = 0; i < n; i++) {
      const lx = -len / 2 + 0.3 + cw * (i + 0.5);
      const lz = -0.05;
      seats.push({ x: x + lx * c + lz * sn, z: z - lx * sn + lz * c, y: SEAT_Y, facing: rotY });
    }
    if (table) {
      const t = buildCoffeeTable(brass, darkMetal);
      t.position.set(table[0], 0, table[1]);
      root.add(t);
      box(table[0], table[1], 0.8, 0.8);
    }
  };
  const colors = ['#6b2d5c', '#2d4a6b', '#5c2d6b', '#2d6b5a', '#7a3b2e', '#3b2d6b'];
  // left lounge: four sofas along the wall facing into the room
  [-12.5, 4.1, 18].forEach((z, i) => sofa(ROOM.minX + 1.1, z, Math.PI / 2, 4.2, colors[i % colors.length], [ROOM.minX + 3.7, z]));
  // Each stage-side sofa faces its own TV, with a clear aisle between them.
  sofa(WATCH_SOFAS.left.x, WATCH_SOFAS.left.z, Math.PI, 4.2, colors[3]);
  sofa(WATCH_SOFAS.right.x, WATCH_SOFAS.right.z, Math.PI, 4.2, colors[4]);
  // back of the room: sofas facing the stage
  for (const [x, i] of [
    [-22, 0],
    [-12, 1],
    [12, 2],
  ] as const) {
    sofa(x, ROOM.maxZ - 1.1, Math.PI, 4.2, colors[i], [x, ROOM.maxZ - 3.6]);
  }
  sofa(22, ROOM.maxZ - 1.1, Math.PI, 4.2, colors[5]);
  // conversation pits in the middle back: two sofas facing each other over a table
  for (const x of [-15, 15]) {
    sofa(x, 9.6, 0, 3.6, colors[x < 0 ? 5 : 1]);
    sofa(x, 14.4, Math.PI, 3.6, colors[x < 0 ? 0 : 3], [x, 12]);
  }

  // cinema row in the middle back, facing the screen: sit here (E) for cinema mode
  {
    const n = CINEMA.seats;
    const row = buildCinemaRow(velvet('#7a1424'), darkMetal, brass, n);
    row.position.set(0, 0, CINEMA.z);
    row.rotation.y = Math.PI; // backs toward the door, seats facing the stage
    root.add(row);
    const half = (n * CINEMA_PITCH) / 2 + 0.25;
    box(0, CINEMA.z + 0.1, half, 0.95);
    for (let i = 0; i < n; i++) {
      // the row is turned 180°: local +x is world −x, local +z (seat front) is world −z
      const lx = -((n - 1) / 2) * CINEMA_PITCH + i * CINEMA_PITCH;
      seats.push({ x: -lx, z: CINEMA.z - 0.1, y: SEAT_Y, facing: Math.PI, cinema: true });
    }
    // low neon panel on the back of the row, facing the door: says what the row is for
    // without blocking anyone's view of the stage
    const board = new THREE.Mesh(new THREE.BoxGeometry(n * CINEMA_PITCH + 0.3, 0.95, 0.08), trimMat);
    board.position.set(0, 0.68, CINEMA.z + 0.92);
    root.add(board);
    const marquee = new THREE.Mesh(
      new THREE.PlaneGeometry(3.8, 0.95),
      new THREE.MeshBasicMaterial({ map: neonSignTexture('cinema', '#ffd166'), transparent: true, toneMapped: false }),
    );
    marquee.position.set(0, 0.7, CINEMA.z + 0.97);
    root.add(marquee);
  }

  // The bar faces the room, with its backbar fitted against the right wall.
  const barX = BAR.counterX;
  const barZ = BAR.centerZ;
  const bar = buildBar(darkMetal, warmGlow);
  bar.position.set(barX, 0, barZ);
  bar.rotation.y = -Math.PI / 2;
  root.add(bar);
  box(barX - 0.1, barZ, 1.9, 3.95);
  box(ROOM.maxX - 0.34, barZ, 0.34, 4.1);
  const stoolMat = velvet('#80304c');
  for (const z of BAR_STOOLS.z) {
    const stool = buildStool(brass, stoolMat);
    stool.position.set(BAR_STOOLS.x, 0, z);
    root.add(stool);
    seats.push({ x: BAR_STOOLS.x, z, y: 0.89, facing: Math.PI / 2 });
  }
  box(BAR_STOOLS.x, -4.15, 0.3, 3.55);

  // armchairs by the right window
  for (const [z, rot] of [
    [9.5, -Math.PI / 2 - 0.4],
    [12.6, -Math.PI / 2 + 0.35],
    [16.4, -Math.PI / 2 - 0.4],
  ] as const) sofa(ROOM.maxX - 2.1, z, rot, 1.5, '#a0522d');

  // ---------- boxing ring (E to climb in; punches only hurt in here) ----------
  {
    const span = RING.half * 2;
    const ringRoot = new THREE.Group();
    ringRoot.position.set(RING.x, 0, RING.z);
    const apron = new THREE.Mesh(
      new RoundedBoxGeometry(span + 0.7, RING.height, span + 0.7, 2, 0.06),
      new THREE.MeshStandardMaterial({ color: '#1b1724', roughness: 0.6, metalness: 0.2 }),
    );
    apron.position.y = RING.height / 2;
    const canvasTop = new THREE.Mesh(
      new THREE.PlaneGeometry(span + 0.5, span + 0.5),
      new THREE.MeshStandardMaterial({ color: '#2a5fb0', roughness: 0.85 }),
    );
    canvasTop.rotation.x = -Math.PI / 2;
    canvasTop.position.y = RING.height + 0.003;
    const logo = new THREE.Mesh(
      new THREE.CircleGeometry(1.5, 48),
      new THREE.MeshStandardMaterial({ color: '#f2f2f7', roughness: 0.8 }),
    );
    logo.rotation.x = -Math.PI / 2;
    logo.position.y = RING.height + 0.006;
    ringRoot.add(apron, canvasTop, logo);
    for (const [y, h] of [
      [RING.height - 0.08, 0.06],
      [0.08, 0.04],
    ] as const) {
      for (const [w, d, x, z] of [
        [span + 0.72, 0.04, 0, (span + 0.7) / 2],
        [span + 0.72, 0.04, 0, -(span + 0.7) / 2],
        [0.04, span + 0.72, (span + 0.7) / 2, 0],
        [0.04, span + 0.72, -(span + 0.7) / 2, 0],
      ] as const) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), ledMat);
        strip.position.set(x, y, z);
        ringRoot.add(strip);
      }
    }
    const postMats = [
      new THREE.MeshStandardMaterial({ color: '#d7263d', roughness: 0.4 }),
      new THREE.MeshStandardMaterial({ color: '#2459d6', roughness: 0.4 }),
      new THREE.MeshStandardMaterial({ color: '#e8e8ee', roughness: 0.4 }),
    ];
    const corners = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const;
    corners.forEach(([cx, cz], i) => {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.75, 12), darkMetal);
      post.position.set(cx * RING.half, RING.height + 0.875, cz * RING.half);
      const pad = new THREE.Mesh(new RoundedBoxGeometry(0.3, 1.2, 0.3, 2, 0.08), postMats[i === 0 ? 0 : i === 2 ? 1 : 2]);
      pad.position.set(cx * (RING.half - 0.08), RING.height + 0.95, cz * (RING.half - 0.08));
      ringRoot.add(post, pad);
    });
    const ropeMats = [postMats[0], postMats[2], postMats[1]];
    [0.5, 0.95, 1.4].forEach((y, level) => {
      for (let i = 0; i < 4; i++) {
        const [ax, az] = corners[i];
        const [bx, bz] = corners[(i + 1) % 4];
        const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, span, 8), ropeMats[level]);
        rope.position.set(((ax + bx) / 2) * RING.half, RING.height + y, ((az + bz) / 2) * RING.half);
        if (az === bz) rope.rotation.z = Math.PI / 2;
        else rope.rotation.x = Math.PI / 2;
        ringRoot.add(rope);
      }
    });
    root.add(ringRoot);
    box(RING.x, RING.z, RING.half + 0.4, RING.half + 0.4);
    const fightSign = new THREE.Mesh(
      new THREE.PlaneGeometry(7, 1.75),
      new THREE.MeshBasicMaterial({ map: neonSignTexture('fight club', '#ff3b3b'), transparent: true, toneMapped: false }),
    );
    fightSign.position.set(RING.x, 6.2, RING.z - RING.half - 0.4);
    root.add(fightSign);
    const hang = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, ROOM.height - 7.1, 4), darkMetal);
    for (const sx of [-2.8, 2.8]) {
      const h = hang.clone();
      h.position.set(RING.x + sx, (ROOM.height + 7.1) / 2, RING.z - RING.half - 0.4);
      root.add(h);
    }
    // Overhead ring light, faked with additive pools (see poolMaterial): warm on the canvas, fainter around it.
    for (const [size, y, opacity] of [
      [RING.half * 2.6, RING.height + 0.015, 0.2],
      [RING.half * 4.4, 0.016, 0.14],
    ] as const) {
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(size, size), poolMaterial(poolTex, '#fff2dd', opacity));
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(RING.x, y, RING.z);
      pool.renderOrder = 1;
      root.add(pool);
    }
  }

  // plants + lamps
  for (const [x, z, s] of [
    [ROOM.minX + 1, -14, 1.4],
    [ROOM.minX + 1, ROOM.maxZ - 1, 1.3],
    [ROOM.maxX - 1, 4.5, 1.3],
    [ROOM.maxX - 1, ROOM.maxZ - 1, 1.3],
    [-23.4, -13.8, 1.1],
    [23.4, -13.8, 1.1],
    [-4.2, ROOM.maxZ - 1, 1],
    [4.2, ROOM.maxZ - 1, 1],
    [-31, 5, 1],
  ] as const) {
    const plant = buildPlant(s);
    plant.position.set(x, 0, z);
    root.add(plant);
    const r = 0.45 * s;
    box(x, z, r, r);
  }
  // Floor lamps. Their warm light is faked with additive pools on the floor and the wall behind them:
  // a real PointLight is evaluated by every lit pixel on screen, and five of them nearly doubled the
  // frame cost for light that only reaches a few metres.
  const floorPoolMat = poolMaterial(poolTex, LAMP_POOL.color, LAMP_POOL.floorOpacity);
  const wallPoolMat = poolMaterial(poolTex, LAMP_POOL.color, LAMP_POOL.wallOpacity);
  for (const [x, z] of [
    [ROOM.minX + 1, -9.8],
    [ROOM.minX + 1, 13.5],
    [-17, ROOM.maxZ - 1],
    [17, ROOM.maxZ - 1],
    [ROOM.maxX - 1, 20],
  ] as const) {
    const lamp = buildFloorLamp(brass, warmGlow);
    lamp.position.set(x, 0, z);
    root.add(lamp);
    const floorPool = new THREE.Mesh(new THREE.PlaneGeometry(LAMP_POOL.floorSize, LAMP_POOL.floorSize), floorPoolMat);
    floorPool.rotation.x = -Math.PI / 2;
    floorPool.position.set(x, 0.012, z);
    // The wall the lamp stands against: the nearest one.
    const toWall = [
      { d: x - ROOM.minX, px: ROOM.minX + 0.02, pz: z, ry: Math.PI / 2 },
      { d: ROOM.maxX - x, px: ROOM.maxX - 0.02, pz: z, ry: -Math.PI / 2 },
      { d: ROOM.maxZ - z, px: x, pz: ROOM.maxZ - 0.02, ry: Math.PI },
    ].sort((a, b) => a.d - b.d)[0];
    const wallPool = new THREE.Mesh(new THREE.PlaneGeometry(LAMP_POOL.wallSize, LAMP_POOL.wallSize), wallPoolMat);
    wallPool.rotation.y = toWall.ry;
    wallPool.position.set(toWall.px, LAMP_POOL.wallY, toWall.pz);
    floorPool.renderOrder = wallPool.renderOrder = 1;
    root.add(floorPool, wallPool);
    box(x, z, 0.3, 0.3);
  }

  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh !== floor && mesh.geometry.type !== 'PlaneGeometry' && mesh.geometry.type !== 'CircleGeometry') {
      mesh.castShadow = mesh.castShadow || mesh.position.y > 0.05 || mesh.parent !== root;
      mesh.receiveShadow = true;
    }
  });
  // Shadow budget: only furniture-sized meshes cast; trims, cables, cups and bolts are too small to read.
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.castShadow) return;
    mesh.geometry.computeBoundingSphere();
    const s = mesh.getWorldScale(new THREE.Vector3());
    if ((mesh.geometry.boundingSphere?.radius ?? 0) * Math.max(s.x, s.y, s.z) < 0.3) mesh.castShadow = false;
  });
  floor.castShadow = false;
  for (const shell of [backWall, leftWall, rightWall, frontWall, ceiling, lip]) shell.castShadow = false;
  panels.castShadow = false;
  bakeStatic(root);

  root.add(bakeFloorContacts(colliders));
  return connectLounge(root, { colliders, stageColliders, seats });
}

/** Precompute soft floor contact shading from the static furniture footprints. */
function bakeFloorContacts(colliders: readonly Box[]): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const u = canvas.width / W;
  const v = canvas.height / D;
  ctx.filter = 'blur(7px)';
  ctx.fillStyle = 'rgba(10, 5, 18, 0.48)';
  for (const { minX, minZ, maxX, maxZ } of colliders) {
    ctx.fillRect((minX - ROOM.minX - 0.45) * u, (minZ - ROOM.minZ - 0.45) * v,
      (maxX - minX + 0.9) * u, (maxZ - minZ + 0.9) * v);
  }
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false, toneMapped: false,
  }));
  mesh.name = 'floor-contact-shading';
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0, 0.025, CZ);
  mesh.visible = false;
  return mesh;
}

/**
 * Merge every static, non-instanced mesh that shares a material (and shadow flags) into one mesh.
 * The lounge never moves, so ~150 small furniture meshes collapse into a few dozen draw calls.
 */
function bakeStatic(root: THREE.Group): void {
  root.updateMatrixWorld(true);
  const groups = new Map<string, { material: THREE.Material; cast: boolean; receive: boolean; geos: THREE.BufferGeometry[]; meshes: THREE.Mesh[] }>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh || mesh.userData.dynamic) return;
    if (Array.isArray(mesh.material)) return;
    const key = `${mesh.material.uuid}|${mesh.castShadow}|${mesh.receiveShadow}`;
    let g = groups.get(key);
    if (!g) {
      g = { material: mesh.material, cast: mesh.castShadow, receive: mesh.receiveShadow, geos: [], meshes: [] };
      groups.set(key, g);
    }
    let geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    for (const name of Object.keys(geo.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name);
    }
    if (!geo.attributes.uv) {
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
    }
    geo.clearGroups();
    geo = geo.applyMatrix4(mesh.matrixWorld);
    g.geos.push(geo);
    g.meshes.push(mesh);
  });
  for (const g of groups.values()) {
    if (g.meshes.length < 2) continue;
    const merged = mergeGeometries(g.geos, false);
    if (!merged) continue;
    for (const m of g.meshes) m.removeFromParent();
    const mesh = new THREE.Mesh(merged, g.material);
    mesh.castShadow = g.cast;
    mesh.receiveShadow = g.receive;
    mesh.name = 'baked';
    root.add(mesh);
  }
}

// ---------- prop factories ----------

function buildSpeaker(metal: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const cab = new THREE.Mesh(
    new RoundedBoxGeometry(1.3, 2.7, 1.0, 2, 0.06),
    new THREE.MeshStandardMaterial({ color: '#141317', roughness: 0.75 }),
  );
  cab.position.y = 1.35;
  g.add(cab);
  const coneMat = new THREE.MeshStandardMaterial({ color: '#0a0a0c', roughness: 0.6 });
  for (const [y, r] of [
    [2.15, 0.3],
    [1.05, 0.48],
  ] as const) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.045, 10, 32), metal);
    ring.position.set(0, y, 0.51);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(r, 0.18, 32, 1, true), coneMat);
    cone.rotation.x = -Math.PI / 2;
    cone.position.set(0, y, 0.46);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(r * 0.25, 16, 10), metal);
    cap.position.set(0, y, 0.43);
    g.add(ring, cone, cap);
  }
  g.traverse((o) => (o.castShadow = true));
  return g;
}

const CINEMA_PITCH = 1.3;

/**
 * A row of theatre recliners (seats face local +z): tall reclined backs, armrests with brass cup
 * holders between seats, on a low plinth. Cushion tops at y 0.8 like the sofas.
 */
function buildCinemaRow(fabric: THREE.Material, frame: THREE.Material, brass: THREE.Material, n: number): THREE.Group {
  const g = new THREE.Group();
  const width = n * CINEMA_PITCH + 0.3;
  const plinth = new THREE.Mesh(new RoundedBoxGeometry(width, 0.2, 1.6, 2, 0.06), frame);
  plinth.position.y = 0.1;
  g.add(plinth);
  for (let i = 0; i < n; i++) {
    const x = -((n - 1) / 2) * CINEMA_PITCH + i * CINEMA_PITCH;
    const seat = new THREE.Mesh(new RoundedBoxGeometry(1.0, 0.42, 1.1, 3, 0.14), fabric);
    seat.position.set(x, 0.59, 0.12);
    g.add(seat);
    const back = new THREE.Mesh(new RoundedBoxGeometry(1.0, 1.55, 0.32, 3, 0.15), fabric);
    back.position.set(x, 1.38, -0.5);
    back.rotation.x = -0.2;
    g.add(back);
    // headrest roll
    const head = new THREE.Mesh(new RoundedBoxGeometry(0.86, 0.3, 0.26, 3, 0.12), fabric);
    head.position.set(x, 2.08, -0.62);
    head.rotation.x = -0.2;
    g.add(head);
  }
  for (let i = 0; i <= n; i++) {
    const x = -(n / 2) * CINEMA_PITCH + i * CINEMA_PITCH;
    const arm = new THREE.Mesh(new RoundedBoxGeometry(0.24, 0.62, 1.2, 2, 0.08), frame);
    arm.position.set(x, 0.51, 0.02);
    g.add(arm);
    const cup = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.018, 6, 20), brass);
    cup.rotation.x = Math.PI / 2;
    cup.position.set(x, 0.83, 0.42);
    g.add(cup);
  }
  g.traverse((o) => (o.castShadow = true));
  return g;
}

function buildSofa(fabric: THREE.Material, legMat: THREE.Material, length: number): THREE.Group {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new RoundedBoxGeometry(length, 0.45, 1.5, 3, 0.12), fabric);
  base.position.y = 0.38;
  g.add(base);
  const back = new THREE.Mesh(new RoundedBoxGeometry(length, 1.0, 0.36, 3, 0.15), fabric);
  back.position.set(0, 0.95, -0.58);
  back.rotation.x = -0.1;
  g.add(back);
  for (const sx of [-1, 1]) {
    const arm = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.75, 1.5, 3, 0.14), fabric);
    arm.position.set(sx * (length / 2 - 0.12), 0.62, 0);
    g.add(arm);
  }
  const seats = Math.max(1, Math.round(length / 1.4));
  const cw = (length - 0.6) / seats;
  for (let i = 0; i < seats; i++) {
    const cushion = new THREE.Mesh(new RoundedBoxGeometry(cw - 0.06, 0.2, 1.05, 3, 0.09), fabric);
    cushion.position.set(-length / 2 + 0.3 + cw * (i + 0.5), 0.7, 0.12);
    g.add(cushion);
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.025, 0.18, 8), legMat);
      leg.position.set(sx * (length / 2 - 0.2), 0.09, sz * 0.6);
      g.add(leg);
    }
  }
  g.traverse((o) => (o.castShadow = true));
  return g;
}

/** Shared by every coffee table, so bakeStatic merges the tops into one draw call. */
let coffeeTop: THREE.MeshStandardMaterial | undefined;

function buildCoffeeTable(brass: THREE.Material, metal: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const top = new THREE.Mesh(
    new THREE.CylinderGeometry(0.75, 0.75, 0.06, 40),
    (coffeeTop ??= new THREE.MeshStandardMaterial({ color: '#d9d4e8', roughness: 0.05, metalness: 0 })),
  );
  top.position.y = 0.48;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.025, 8, 48), brass);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.48;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 0.45, 12), metal);
  stem.position.y = 0.23;
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.45, 0.04, 32), brass);
  foot.position.y = 0.02;
  // drinks
  const cup = new THREE.Mesh(
    new THREE.CylinderGeometry(0.07, 0.055, 0.16, 16),
    new THREE.MeshStandardMaterial({ color: '#ff7a59', emissive: '#ff4f2a', emissiveIntensity: 0.3, roughness: 0.2 }),
  );
  cup.position.set(0.25, 0.59, 0.1);
  const cup2 = cup.clone();
  cup2.position.set(-0.2, 0.59, -0.25);
  g.add(top, rim, stem, foot, cup, cup2);
  g.traverse((o) => (o.castShadow = true));
  return g;
}

function buildBar(metal: THREE.Material, glow: THREE.Material): THREE.Group {
  const bar = new THREE.Group();
  bar.name = 'bar';
  const walnut = new THREE.MeshStandardMaterial({
    color: '#653627', roughness: 0.61, emissive: '#653627', emissiveIntensity: 0.22,
  });
  const stone = new THREE.MeshStandardMaterial({
    color: '#332c38', roughness: 0.27, metalness: 0.14, emissive: '#332c38', emissiveIntensity: 0.16,
  });
  const bronze = new THREE.MeshStandardMaterial({
    color: '#bf8650', roughness: 0.37, metalness: 0.52, emissive: '#bf8650', emissiveIntensity: 0.22,
  });
  const niche = new THREE.MeshStandardMaterial({
    color: '#56333a', roughness: 0.75, emissive: '#b66d43', emissiveIntensity: 0.26,
  });

  const panel = (material: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    bar.add(mesh);
  };

  const counter = new THREE.Mesh(new RoundedBoxGeometry(7.6, 1.13, 1.1, 2, 0.06), metal);
  counter.position.set(0, 0.565, 1.4);
  const top = new THREE.Mesh(new RoundedBoxGeometry(7.72, 0.12, 1.35, 2, 0.055), stone);
  top.position.set(0, 1.19, 1.4);
  bar.add(counter, top);

  // Warm light traces the edge of the stone and picks out the walnut ribs.
  const rib = new THREE.BoxGeometry(0.108, 0.84, 0.07);
  for (let i = 0; i < 47; i++) {
    const slat = new THREE.Mesh(rib, walnut);
    slat.position.set((i - 23) * 0.16, 0.59, 1.959);
    bar.add(slat);
  }
  panel(glow, 7.48, 0.034, 0.024, 0, 1.055, 1.963);
  panel(bronze, 7.4, 0.048, 0.04, 0, 0.17, 1.99);

  // A framed backbar brings the neon and shelves into one composition.
  panel(metal, 8.18, 5.45, 0.17, 0, 2.725, -2.99);
  panel(walnut, 8.02, 1.08, 0.54, 0, 0.54, -2.72);
  panel(stone, 8.12, 0.1, 0.64, 0, 1.13, -2.72);
  panel(walnut, 8.18, 0.18, 0.62, 0, 5.41, -2.73);
  panel(bronze, 8.0, 0.032, 0.035, 0, 5.29, -2.405);
  panel(niche, 7.98, 2.55, 0.04, 0, 2.46, -2.88);
  for (const x of [-4, -1.31, 1.31, 4]) {
    panel(walnut, 0.16, 4.18, 0.54, x, 3.27, -2.72);
  }
  for (const y of [1.26, 2.45, 3.66]) {
    panel(walnut, 7.96, 0.085, 0.58, 0, y, -2.68);
    panel(y === 1.26 ? bronze : glow, 7.86, 0.03, 0.035, 0, y - 0.04, -2.43);
  }

  const marquee = new THREE.Mesh(
    new THREE.PlaneGeometry(5.2, 1.3),
    new THREE.MeshBasicMaterial({
      map: neonSignTexture('bar', '#ffae65'), transparent: true, depthWrite: false, toneMapped: false,
    }),
  );
  marquee.position.set(0, 4.52, -2.866);
  bar.add(marquee);
  for (const x of [-2.36, 2.36]) {
    panel(bronze, 1.34, 0.023, 0.034, x, 4.5, -2.86);
  }

  // Varied silhouettes in grouped rows read as bottles from across the room.
  const bottleGeo = new THREE.CylinderGeometry(0.08, 0.095, 0.38, 10);
  const neckGeo = new THREE.CylinderGeometry(0.029, 0.046, 0.17, 8);
  const colors = ['#c27c3b', '#66886d', '#a74e55', '#7377a6'];
  const bottles = colors.map((): THREE.BufferGeometry[] => []);
  for (const [row, y] of [1.305, 2.495].entries()) {
    for (const [bay, center] of [-2.65, 0, 2.65].entries()) {
      for (let i = 0; i < 7; i++) {
        const height = [1.24, 0.85, 1.08, 0.94][(i + row + bay) % 4];
        const x = center + (i - 3) * 0.3;
        const z = -2.63 + (i % 2) * 0.08;
        const group = bottles[(Math.floor(i / 2) + row + bay) % colors.length];
        group.push(
          bottleGeo.clone().scale(1, height, 1).translate(x, y + 0.19 * height, z),
          neckGeo.clone().translate(x, y + 0.38 * height + 0.08, z),
        );
      }
    }
  }
  bottles.forEach((geometries, i) => {
    const color = colors[i];
    const glass = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.46, roughness: 0.28 });
    bar.add(new THREE.Mesh(mergeGeometries(geometries), glass));
  });
  return bar;
}

function buildStool(brass: THREE.Material, seat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.8, 10), brass);
  pole.position.y = 0.4;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.25, 0.03, 20), brass);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.015, 6, 20), brass);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.35;
  const cushion = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.25, 0.14, 24), seat);
  cushion.position.y = 0.82;
  g.add(pole, base, ring, cushion);
  g.traverse((o) => (o.castShadow = true));
  return g;
}

function buildPlant(scale: number): THREE.Group {
  const g = new THREE.Group();
  const pot = new THREE.Mesh(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.0, 0),
        new THREE.Vector2(0.28, 0),
        new THREE.Vector2(0.36, 0.55),
        new THREE.Vector2(0.4, 0.6),
        new THREE.Vector2(0.34, 0.6),
      ],
      24,
    ),
    new THREE.MeshStandardMaterial({ color: '#e8dccb', roughness: 0.6 }),
  );
  g.add(pot);
  const leafMat = new THREE.MeshStandardMaterial({ color: '#2f7d4f', roughness: 0.55, side: THREE.DoubleSide });
  const leafShape = new THREE.Shape();
  leafShape.moveTo(0, 0);
  leafShape.quadraticCurveTo(0.18, 0.35, 0, 0.8);
  leafShape.quadraticCurveTo(-0.18, 0.35, 0, 0);
  const leafGeo = new THREE.ShapeGeometry(leafShape, 6);
  const dummy = new THREE.Object3D();
  const leaves: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2;
    const tilt = 0.35 + (i % 3) * 0.22;
    dummy.position.set(0, 0.55, 0);
    dummy.rotation.set(0, a, 0);
    dummy.rotateX(-tilt);
    dummy.scale.setScalar(0.9 + (i % 4) * 0.18);
    dummy.updateMatrix();
    leaves.push(leafGeo.clone().applyMatrix4(dummy.matrix));
  }
  g.add(new THREE.Mesh(mergeGeometries(leaves), leafMat));
  g.scale.setScalar(scale * 1.25);
  g.traverse((o) => (o.castShadow = true));
  return g;
}

function buildFloorLamp(brass: THREE.Material, glow: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.05, 24), brass);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.0, 8), brass);
  pole.position.y = 1.0;
  const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.38, 0.45, 24, 1, true), glow);
  shade.position.y = 2.05;
  const bulb = new THREE.Mesh(
    new THREE.SphereGeometry(0.1, 12, 10),
    new THREE.MeshBasicMaterial({ color: '#fff1d6' }),
  );
  bulb.position.y = 1.95;
  g.add(base, pole, shade, bulb);
  g.traverse((o) => (o.castShadow = true));
  bulb.castShadow = false;
  return g;
}
