import type { PoolGroup } from '../../shared/pool';
import { setPoolBadge } from '../ui/poolBadge';
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ALL_EMOTES, AVATAR_COLORS, readableColor, type AvatarLook, type DrinkId, type EmoteId } from '../../shared/protocol';
import { buildDrink } from './drinks';
import { HopArc } from './HopArc';
import { BREAK_CYCLE, emotePose, neutral, POSE_KEYS, type Pose } from './emotes';
import { radialTexture } from '../world/textures';
import { buildBack, buildBalloon, buildFace, buildHat, buildNeck, disposeObject, type Accessory } from './accessories';

const shared = {
  eyeShine: new THREE.MeshBasicMaterial({ color: '#ffffff' }),
  blush: new THREE.MeshBasicMaterial({ color: '#ff8fb1', transparent: true, opacity: 0.6, depthWrite: false }),
  shadow: new THREE.MeshBasicMaterial({
    map: radialTexture('rgba(0,0,0,0.5)', 'rgba(0,0,0,0)'),
    transparent: true,
    depthWrite: false,
  }),
};

const TORSO = new THREE.Vector3();
const HEAD = new THREE.Vector3();

let starTex: THREE.CanvasTexture | null = null;
function starTexture(): THREE.CanvasTexture {
  if (starTex) return starTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.translate(32, 32);
  g.fillStyle = '#ffe14d';
  g.strokeStyle = '#b8860b';
  g.lineWidth = 3;
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 11 : 26;
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  g.closePath();
  g.fill();
  g.stroke();
  starTex = new THREE.CanvasTexture(c);
  starTex.colorSpace = THREE.SRGBColorSpace;
  return starTex;
}

type Action = { kind: 'punch' | 'hit' | 'ko' | 'cheers'; start: number; side: number; until: number };

/** Jump timing (s) and apex height (world units): a quick crouch, the hop, a squash on landing. */
const JUMP = { crouch: 0.07, air: 0.58, land: 0.14, height: 1.4 } as const;
const JUMP_TOTAL = JUMP.crouch + JUMP.air + JUMP.land;
// Only the bottom of the transformed box matters for floor moves.
function bottomY(box: THREE.Box3, world: THREE.Matrix4): number {
  const m = world.elements;
  return m[13] + m[1] * (m[1] < 0 ? box.max.x : box.min.x)
    + m[5] * (m[5] < 0 ? box.max.y : box.min.y)
    + m[9] * (m[9] < 0 ? box.max.z : box.min.z);
}

const geo = {
  head: new THREE.SphereGeometry(0.48, 32, 24),
  ear: new THREE.SphereGeometry(0.15, 16, 12),
  body: new THREE.CapsuleGeometry(0.32, 0.32, 8, 20),
  belly: new THREE.SphereGeometry(0.26, 20, 14),
  arm: new THREE.CapsuleGeometry(0.09, 0.3, 6, 10),
  leg: new THREE.CapsuleGeometry(0.11, 0.18, 6, 10),
  shoe: new THREE.SphereGeometry(0.14, 14, 10),
  eye: new THREE.SphereGeometry(0.075, 14, 10),
  shine: new THREE.SphereGeometry(0.025, 8, 6),
  blush: new THREE.CircleGeometry(0.07, 16),
  shadow: new THREE.PlaneGeometry(1.3, 1.3),
};
const distantGeometries = new Map<THREE.BufferGeometry, THREE.BufferGeometry>([
  [geo.head, new THREE.SphereGeometry(0.48, 16, 12)],
  [geo.ear, new THREE.SphereGeometry(0.15, 8, 6)],
  [geo.body, new THREE.CapsuleGeometry(0.32, 0.32, 4, 10)],
  [geo.belly, new THREE.SphereGeometry(0.26, 10, 7)],
  [geo.arm, new THREE.CapsuleGeometry(0.09, 0.3, 3, 6)],
  [geo.leg, new THREE.CapsuleGeometry(0.11, 0.18, 3, 6)],
  [geo.shoe, new THREE.SphereGeometry(0.14, 8, 6)],
  [geo.eye, new THREE.SphereGeometry(0.075, 8, 6)],
  [geo.shine, new THREE.SphereGeometry(0.025, 6, 4)],
]);

/**
 * The plush body is drawn one mesh per joint, not one per primitive: a joint's primitives are merged
 * into one geometry whose vertices carry a material slot, and the avatar's material looks the slot's
 * colour and roughness up in the shader. That keeps every part's look while an avatar costs ~9 draw
 * calls instead of ~24 (and 6 shadow casters instead of 23), which is what limits busy rooms on
 * slower CPUs.
 */
const SLOT = { body: 0, dark: 1, light: 2, shoe: 3, eye: 4 } as const;
/** Roughness of each slot, from the per-part materials this replaced. */
const SLOT_ROUGHNESS = new Float32Array([0.75, 0.8, 0.9, 0.5, 0.15]);
const SHOE_COLOR = new THREE.Color('#f4f1f8');
const EYE_COLOR = new THREE.Color('#15101c');
const CREAM = new THREE.Color('#fff8f0');

type V3 = [number, number, number];
type PartSpec = { geo: THREE.BufferGeometry; slot?: number; pos?: V3; rot?: V3; scale?: V3 };
type BakedPart = {
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry;
  /** Each primitive's bounds in the joint frame (the floor clamp of floor moves). */
  boxes: THREE.Box3[];
};

function bakePart(specs: PartSpec[]): BakedPart {
  const matrix = new THREE.Matrix4();
  const boxes: THREE.Box3[] = [];
  const build = (far: boolean) => {
    const geometries = specs.map(({ geo: source, slot, pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1] }) => {
      const g = ((far && distantGeometries.get(source)) || source).clone();
      g.deleteAttribute('uv');
      matrix.compose(
        new THREE.Vector3(...pos),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
        new THREE.Vector3(...scale),
      );
      g.applyMatrix4(matrix);
      if (slot !== undefined) {
        g.setAttribute('partSlot', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count).fill(slot), 1));
      }
      if (!far) {
        g.computeBoundingBox();
        boxes.push(g.boundingBox!.clone());
      }
      return g;
    });
    const merged = mergeGeometries(geometries);
    if (!merged) throw new Error('Avatar parts could not be merged');
    for (const g of geometries) g.dispose();
    return merged;
  };
  const near = build(false);
  return { near, far: specs.some((s) => distantGeometries.has(s.geo)) ? build(true) : near, boxes };
}

type PartKey = 'leg' | 'arm' | 'torso' | 'head' | 'shine' | 'blush';
let baked: Record<PartKey, BakedPart> | null = null;

/** Joint geometries, shared by every avatar (both legs, and both arms, are the same shape). */
function bakedParts(): Record<PartKey, BakedPart> {
  if (baked) return baked;
  const head: PartSpec[] = [{ geo: geo.head, slot: SLOT.body, pos: [0, 0.36, 0], scale: [1.05, 0.95, 1] }];
  const shine: PartSpec[] = [];
  const blush: PartSpec[] = [];
  for (const sx of [-1, 1]) {
    head.push(
      { geo: geo.ear, slot: SLOT.body, pos: [sx * 0.32, 0.76, -0.04], scale: [1, 1.15, 0.7] },
      { geo: geo.ear, slot: SLOT.light, pos: [sx * 0.32, 0.75, 0.04], scale: [0.55, 0.7, 0.3] },
      { geo: geo.eye, slot: SLOT.eye, pos: [sx * 0.16, 0.4, 0.41], scale: [0.85, 1.15, 0.6] },
    );
    shine.push({ geo: geo.shine, pos: [sx * 0.16 + 0.025, 0.44, 0.46] });
    blush.push({ geo: geo.blush, pos: [sx * 0.27, 0.27, 0.4], rot: [0, sx * 0.55, 0] });
  }
  head.push(
    { geo: geo.ear, slot: SLOT.light, pos: [0, 0.24, 0.43], scale: [0.9, 0.6, 0.5] }, // snout
    { geo: geo.shine, slot: SLOT.eye, pos: [0, 0.29, 0.5], scale: [1.6, 1.1, 1] }, // nose
  );
  baked = {
    leg: bakePart([
      { geo: geo.leg, slot: SLOT.dark, pos: [0, -0.17, 0] },
      { geo: geo.shoe, slot: SLOT.shoe, pos: [0, -0.34, 0.05], scale: [1, 0.6, 1.35] },
    ]),
    arm: bakePart([
      { geo: geo.arm, slot: SLOT.body, pos: [0, -0.2, 0] },
      { geo: geo.shoe, slot: SLOT.light, pos: [0, -0.42, 0], scale: [0.62, 0.62, 0.62] }, // hand
    ]),
    torso: bakePart([
      { geo: geo.body, slot: SLOT.body, pos: [0, 0.78, 0], scale: [1, 1, 0.88] },
      { geo: geo.belly, slot: SLOT.light, pos: [0, 0.74, 0.17], scale: [0.9, 1.05, 0.5] },
    ]),
    head: bakePart(head),
    shine: bakePart(shine),
    blush: bakePart(blush),
  };
  return baked;
}

/** One avatar's body material: `colors` (one per SLOT) are read per vertex through `partSlot`. */
function plushMaterial(colors: THREE.Color[]): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.partColors = { value: colors };
    shader.uniforms.partRoughness = { value: SLOT_ROUGHNESS };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <color_pars_vertex>',
        `#include <color_pars_vertex>
attribute float partSlot;
uniform vec3 partColors[ ${colors.length} ];
uniform float partRoughness[ ${colors.length} ];
varying vec3 vPartColor;
varying float vPartRoughness;`,
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
int partIndex = int( partSlot + 0.5 );
vPartColor = partColors[ partIndex ];
vPartRoughness = partRoughness[ partIndex ];`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_pars_fragment>', '#include <color_pars_fragment>\nvarying vec3 vPartColor;\nvarying float vPartRoughness;')
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse * vPartColor, opacity );')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vPartRoughness;');
  };
  // Every avatar shares one program; only the colour uniforms differ.
  material.customProgramCacheKey = () => 'plush-parts';
  return material;
}

/** A plush mascot built from authored primitives with named joints for procedural animation. */
export class Avatar {
  readonly root = new THREE.Group();
  readonly position = new THREE.Vector3();
  private readonly rig = new THREE.Group();
  private readonly headPivot = new THREE.Group();
  private readonly armL = new THREE.Group();
  private readonly armR = new THREE.Group();
  private readonly legL = new THREE.Group();
  private readonly legR = new THREE.Group();
  /** Head frame (origin = head centre): hats and face accessories. */
  private readonly hatSlot = new THREE.Group();
  /** Rig frame: neck and back accessories. */
  private readonly bodySlot = new THREE.Group();
  /** Root frame (does not spin with emotes): balloon. */
  private readonly floatSlot = new THREE.Group();
  private accessoryUpdates: NonNullable<Accessory['update']>[] = [];
  private distantDetail = false;
  private readonly bodyParts: { mesh: THREE.Mesh; near: THREE.BufferGeometry; far: THREE.BufferGeometry }[] = [];
  /** Body, dark (legs), light (belly, hands, snout), shoe and eye colours: see SLOT. */
  private readonly partColors = [new THREE.Color(), new THREE.Color(), new THREE.Color(), SHOE_COLOR.clone(), EYE_COLOR.clone()];
  private readonly plush = plushMaterial(this.partColors);
  private readonly label: HTMLDivElement;
  private readonly nameEl: HTMLSpanElement;
  private readonly badgesEl: HTMLSpanElement;
  private readonly poolBadgeEl: HTMLSpanElement;
  private readonly tagRow: HTMLDivElement;
  private readonly stars = new THREE.Group();
  private action: Action | null = null;
  private punchSide = 1;
  private lastHitAt = -10;
  private badges = { dj: false, mic: false };
  private readonly bubbleEl: HTMLDivElement;
  private readonly labelObj: CSS2DObject;
  private bubbleTimer: ReturnType<typeof setTimeout> | null = null;
  private walk = 0;
  private walkPhase = 0;
  /** Yaw of the body; π = facing the stage screen (−z). */
  private facing = Math.PI;
  private idleSeed = Math.random() * 10;
  private ring: THREE.Mesh | null = null;
  private emoteId: EmoteId | null = null;
  /** Emote whose pose is still blending out after it stopped. */
  private fadingEmote: EmoteId | null = null;
  private emoteStart = 0;
  private emoteW = 0;
  /** Facing to turn to while standing still (seat direction, or towards the crowd on stage). */
  danceBeat: number | null = null;
  danceCombo = 0;
  faceHint: number | null = null;
  /** A short "turn to look at" (cheers): beats faceHint while standing still. */
  private turn: { yaw: number; until: number } | null = null;
  /** The drink in the right hand. */
  private readonly handProp = new THREE.Group();
  private drinkId: DrinkId | null = null;
  /** Smoothed height of the feet: position.y is the target; changes play as a little hop. */
  private readonly hop = new HopArc();
  /** When the current jump started (s, performance clock; may be ahead for a delayed remote jump). */
  private jumpStart: number | null = null;
  /** Called once when a jump touches down (the local player plays a thump). */
  onLand: (() => void) | null = null;
  private readonly shadow: THREE.Mesh;
  private readonly base = neutral();
  private readonly emo = neutral();
  private readonly previousDance = neutral();
  private readonly danceFrom = neutral();
  private danceStyle = '';
  private danceBlend = 0;

  constructor(
    name: string,
    look: AvatarLook,
    readonly isLocal = false,
    outfit?: { head: THREE.Group; body: THREE.Group },
  ) {
    this.root.name = 'avatar';

    const shadow = (this.shadow = new THREE.Mesh(geo.shadow, shared.shadow));
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.015;
    shadow.renderOrder = 1;
    this.root.add(shadow);

    if (isLocal) {
      this.ring = new THREE.Mesh(
        new THREE.RingGeometry(0.5, 0.58, 40),
        new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, depthWrite: false }),
      );
      this.ring.rotation.x = -Math.PI / 2;
      this.ring.position.y = 0.02;
      this.root.add(this.ring);
    }

    this.root.add(this.rig);
    this.rig.rotation.order = 'YXZ'; // yaw first so spins work while tilted (breakdance)

    const parts = bakedParts();
    const part = (parent: THREE.Object3D, key: PartKey, material: THREE.Material, castShadow = true) => {
      const { near, far, boxes } = parts[key];
      const mesh = new THREE.Mesh(near, material);
      mesh.castShadow = castShadow;
      mesh.userData.partBoxes = boxes;
      parent.add(mesh);
      if (!isLocal && far !== near) this.bodyParts.push({ mesh, near, far });
    };

    // legs
    for (const [pivot, x] of [
      [this.legL, -0.15],
      [this.legR, 0.15],
    ] as const) {
      pivot.position.set(x, 0.42, 0);
      part(pivot, 'leg', this.plush);
      this.rig.add(pivot);
    }

    // body
    part(this.rig, 'torso', this.plush);

    // arms
    for (const [pivot, x, side] of [
      [this.armL, -0.36, -1],
      [this.armR, 0.36, 1],
    ] as const) {
      pivot.position.set(x, 1.0, 0);
      pivot.rotation.z = side * 0.35;
      part(pivot, 'arm', this.plush);
      if (side > 0) {
        this.handProp.position.set(0.02, -0.47, 0.11);
        this.handProp.scale.setScalar(1.6); // chibi proportions: big head, big cup
        pivot.add(this.handProp);
      }
      this.rig.add(pivot);
    }

    // head: ears, eyes, snout and nose are in the head mesh; the eye shine and blush are unlit / see-through
    this.headPivot.position.y = 1.18;
    part(this.headPivot, 'head', this.plush);
    part(this.headPivot, 'shine', shared.eyeShine, false);
    part(this.headPivot, 'blush', shared.blush, false);
    this.hatSlot.position.y = 0.36;
    this.headPivot.add(this.hatSlot);
    this.rig.add(this.headPivot, this.bodySlot);
    this.root.add(this.floatSlot);

    // DOM label: chat bubble above the name tag
    this.label = document.createElement('div');
    this.label.className = 'avatar-label';
    this.bubbleEl = document.createElement('div');
    this.bubbleEl.className = 'bubble';
    this.nameEl = document.createElement('span');
    this.nameEl.className = 'name-tag';
    if (isLocal) this.nameEl.classList.add('is-self');
    this.badgesEl = document.createElement('span');
    this.badgesEl.className = 'tag-badges';
    this.tagRow = document.createElement('div');
    this.tagRow.className = 'tag-row';
    this.poolBadgeEl = document.createElement('span');
    this.poolBadgeEl.className = 'pool-group-badge';
    this.poolBadgeEl.hidden = true;
    this.tagRow.append(this.badgesEl, this.nameEl, this.poolBadgeEl);
    this.label.append(this.bubbleEl, this.tagRow);

    // dizzy stars (shown while knocked out / just after a hit)
    for (let i = 0; i < 3; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: starTexture(), transparent: true, depthWrite: false }));
      s.scale.setScalar(0.22);
      this.stars.add(s);
    }
    this.stars.visible = false;
    this.root.add(this.stars);
    this.labelObj = new CSS2DObject(this.label);
    this.labelObj.position.set(0, 2.25, 0);
    this.labelObj.center.set(0.5, 1);
    this.root.add(this.labelObj);

    this.setName(name);
    this.setLook(look);
    if (outfit) {
      this.labelObj.renderOrder = 1;
      this.hatSlot.add(outfit.head);
      this.bodySlot.add(outfit.body);
    }
  }

  setName(name: string): void {
    this.nameEl.textContent = name;
  }

  setPoolGroup(group: PoolGroup | null): void {
    setPoolBadge(this.poolBadgeEl, group);
  }

  setHost(isHost: boolean): void {
    this.nameEl.classList.toggle('is-host', isHost);
  }

  setBadges(b: Partial<{ dj: boolean; mic: boolean }>): void {
    Object.assign(this.badges, b);
    this.badgesEl.textContent = `${this.badges.dj ? '🎧' : ''}${this.badges.mic ? '🎤' : ''}`;
    this.badgesEl.hidden = !this.badgesEl.textContent;
  }

  setSpeaking(on: boolean): void {
    this.tagRow.classList.toggle('speaking', on);
  }

  /** Facing angle (atan2(x, z)) of the body. */
  get heading(): number {
    return this.facing;
  }

  get drink(): DrinkId | null {
    return this.drinkId;
  }

  setDrink(drink: DrinkId | null): void {
    if (drink === this.drinkId) return;
    this.drinkId = drink;
    this.handProp.clear();
    if (drink) this.handProp.add(buildDrink(drink));
  }

  /** Raise the glass to the middle of the circle. */
  playCheers(): void {
    const now = performance.now() / 1000;
    if (this.action?.kind === 'ko') return;
    this.action = { kind: 'cheers', start: now, side: 1, until: now + 1.25 };
  }

  /** Turn to face a point for a moment (e.g. the middle of a toast). */
  faceTowards(x: number, z: number, seconds: number): void {
    this.turn = { yaw: Math.atan2(x - this.position.x, z - this.position.z), until: performance.now() / 1000 + seconds };
  }

  /** An emoji that floats up from the head and fades. */
  react(emoji: string): void {
    const el = document.createElement('span');
    el.className = 'react-float';
    el.textContent = emoji;
    el.style.setProperty('--dx', `${Math.round((Math.random() - 0.5) * 50)}px`);
    el.style.setProperty('--rot', `${Math.round((Math.random() - 0.5) * 40)}deg`);
    el.addEventListener('animationend', () => el.remove(), { once: true });
    this.label.appendChild(el);
    // keep the DOM small when someone spams
    const floats = this.label.querySelectorAll('.react-float');
    if (floats.length > 8) floats[0].remove();
  }

  playPunch(): void {
    const now = performance.now() / 1000;
    if (this.action?.kind === 'ko') return;
    this.punchSide = -this.punchSide;
    this.action = { kind: 'punch', start: now, side: this.punchSide, until: now + 0.32 };
  }

  /**
   * Jump in place (walking carries on underneath). `delay`: start this many seconds from now, so a
   * remote jump lines up with its interpolated walk. False while already in the air or knocked out.
   */
  playJump(delay = 0): boolean {
    const now = performance.now() / 1000;
    if (this.knockedOut || this.jumping(now)) return false;
    this.jumpStart = now + Math.max(0, delay);
    this.landed = false;
    return true;
  }

  private jumping(now: number): boolean {
    return this.jumpStart !== null && now < this.jumpStart + JUMP_TOTAL;
  }

  /** Took a hit; `koSeconds` > 0 = knocked out (lie down, stars). */
  playHit(koSeconds = 0): void {
    const now = performance.now() / 1000;
    this.lastHitAt = now;
    if (koSeconds > 0) this.action = { kind: 'ko', start: now, side: 1, until: now + koSeconds };
    else if (this.action?.kind !== 'ko') this.action = { kind: 'hit', start: now, side: 1, until: now + 0.45 };
  }

  get knockedOut(): boolean {
    return this.action?.kind === 'ko' && performance.now() / 1000 < this.action.until;
  }

  /** Recovered early (server healed us). */
  wakeUp(): void {
    if (this.action?.kind === 'ko') this.action.until = Math.min(this.action.until, performance.now() / 1000);
  }

  /** Jump pose on top of everything else; returns 0..1 of the apex height (for the shadow). */
  private applyJump(out: Pose, now: number): number {
    if (this.jumpStart === null) return 0;
    const u = now - this.jumpStart;
    if (u < 0) return 0;
    if (u >= JUMP_TOTAL) {
      this.jumpStart = null;
      return 0;
    }
    const mix = (a: number, b: number, k: number) => a + (b - a) * k;
    if (u < JUMP.crouch) {
      // anticipation: dip and squash
      const k = Math.sin((u / JUMP.crouch) * (Math.PI / 2));
      out.y -= 0.07 * k;
      out.sy *= 1 - 0.12 * k;
      return 0;
    }
    if (u < JUMP.crouch + JUMP.air) {
      const a = (u - JUMP.crouch) / JUMP.air;
      const h = 4 * a * (1 - a); // parabola, 1 at the apex
      out.y += JUMP.height * h;
      // stretch on the way up, round out at the top
      out.sy *= 1 + 0.1 * Math.max(0, 1 - a * 2.2);
      const tuck = Math.sin(a * Math.PI);
      out.legLx = mix(out.legLx, -0.55, tuck);
      out.legRx = mix(out.legRx, -0.35, tuck);
      out.armLz = mix(out.armLz, -1.5, tuck);
      if (!this.drinkId) out.armRz = mix(out.armRz, 1.5, tuck); // keep the drink level
      out.headX = mix(out.headX, -0.12, tuck);
      return h;
    }
    const l = (u - JUMP.crouch - JUMP.air) / JUMP.land;
    if (this.onLand && l < 0.5 && !this.landed) {
      this.landed = true;
      this.onLand();
    }
    // landing: squash and recover
    const k = Math.sin(l * Math.PI);
    out.y -= 0.08 * k;
    out.sy *= 1 - 0.16 * k;
    return 0;
  }

  private landed = false;

  private applyAction(out: Pose, now: number): void {
    const act = this.action;
    if (!act) return;
    const smooth = (x: number) => {
      const c = Math.min(1, Math.max(0, x));
      return c * c * (3 - 2 * c);
    };
    const mix = (a: number, b: number, k: number) => a + (b - a) * k;
    const u = (now - act.start) / Math.max(0.01, act.until - act.start);
    if (act.kind === 'cheers') {
      if (u >= 1) {
        this.action = null;
        return;
      }
      // up and forward fast, hold for the clink, ease back down
      const k = u < 0.25 ? smooth(u / 0.25) : u < 0.6 ? 1 : 1 - smooth((u - 0.6) / 0.4);
      out.armRx = mix(out.armRx, -2.35, k);
      out.armRz = mix(out.armRz, -0.15, k);
      out.rx += 0.1 * k;
      out.headX -= 0.15 * k;
      return;
    }
    if (act.kind === 'punch') {
      if (u >= 1) {
        this.action = null;
        return;
      }
      const k = Math.sin(Math.min(1, u) * Math.PI);
      if (act.side > 0) {
        out.armRx = mix(out.armRx, -1.6, k);
        out.armRz = mix(out.armRz, 0.1, k);
        out.armLx = mix(out.armLx, -1.0, k * 0.7);
        out.armLz = mix(out.armLz, -0.2, k * 0.7);
      } else {
        out.armLx = mix(out.armLx, -1.6, k);
        out.armLz = mix(out.armLz, -0.1, k);
        out.armRx = mix(out.armRx, -1.0, k * 0.7);
        out.armRz = mix(out.armRz, 0.2, k * 0.7);
      }
      out.ry += -act.side * 0.35 * k;
      out.rx += 0.12 * k;
      return;
    }
    if (act.kind === 'hit') {
      if (u >= 1) {
        this.action = null;
        return;
      }
      const k = Math.sin(Math.min(1, u) * Math.PI);
      out.rx -= 0.32 * k;
      out.headX -= 0.35 * k;
      out.armLz = mix(out.armLz, -1.1, k);
      out.armRz = mix(out.armRz, 1.1, k);
      return;
    }
    // KO: fall on the back, lie there, then get up over half a second.
    const down = smooth((now - act.start) / 0.35);
    const up = smooth((now - act.until) / 0.5);
    if (up >= 1) {
      this.action = null;
      return;
    }
    const k = down * (1 - up);
    out.rx = mix(out.rx, -1.5, k);
    out.ry = mix(out.ry, 0, k);
    out.ground = Math.max(out.ground, k);
    out.armLz = mix(out.armLz, -1.4, k);
    out.armRz = mix(out.armRz, 1.4, k);
    out.armLx = mix(out.armLx, 0, k);
    out.armRx = mix(out.armRx, 0, k);
    out.legLz = mix(out.legLz, -0.3, k);
    out.legRz = mix(out.legRz, 0.3, k);
    out.headZ = mix(out.headZ, Math.sin(now * 3) * 0.3, k);
  }

  setLook(look: AvatarLook): void {
    const base = new THREE.Color(AVATAR_COLORS[look.color] ?? AVATAR_COLORS[0]);
    const [body, dark, light] = this.partColors;
    body.copy(base);
    dark.copy(base).multiplyScalar(0.62);
    light.copy(base).lerp(CREAM, 0.65);
    const ui = readableColor(`#${base.getHexString()}`);
    this.nameEl.style.setProperty('--tag', ui);
    if (this.ring) (this.ring.material as THREE.MeshBasicMaterial).color.set(ui);
    this.setAccessories(look, base);
  }

  private setAccessories(look: AvatarLook, base: THREE.Color): void {
    for (const slot of [this.hatSlot, this.bodySlot, this.floatSlot]) {
      for (const c of [...slot.children]) {
        disposeObject(c);
        slot.remove(c);
      }
    }
    this.accessoryUpdates = [];
    const palette = {
      base,
      accent: new THREE.Color().setHSL((base.getHSL({ h: 0, s: 0, l: 0 }).h + 0.5) % 1, 0.7, 0.55),
    };
    const mount = (slot: THREE.Group, acc: Accessory | null, castShadow = true) => {
      if (!acc) return;
      acc.object.traverse((o) => {
        if (o.parent && o.parent.userData.noGround) o.userData.noGround = true;
        o.castShadow = castShadow && !o.userData.noGround && (o as THREE.Mesh).isMesh;
      });
      slot.add(acc.object);
      if (acc.update) this.accessoryUpdates.push(acc.update);
    };
    mount(this.hatSlot, buildHat(look.hat, palette));
    // Avatars receive no shadows, and face and neck items sit inside the body's own shadow on the floor:
    // casting them only adds shadow-pass draw calls. The scarf's tail swings clear of the chest, so it casts.
    mount(this.hatSlot, buildFace(look.face, palette), false);
    mount(this.bodySlot, buildNeck(look.neck, palette), look.neck === 'scarf');
    mount(this.bodySlot, buildBack(look.back, palette));
    if (look.back === 'balloon') mount(this.floatSlot, buildBalloon(palette));
  }

  say(text: string): void {
    this.bubbleEl.textContent = text;
    this.bubbleEl.classList.remove('show');
    void this.bubbleEl.offsetWidth; // restart pop animation
    this.bubbleEl.classList.add('show');
    if (this.bubbleTimer) clearTimeout(this.bubbleTimer);
    this.bubbleTimer = setTimeout(() => this.bubbleEl.classList.remove('show'), 6000);
  }

  /** Start (or stop with null) an emote; `elapsed` lets late joiners land mid-move. */
  setEmote(id: EmoteId | null, elapsed = 0): void {
    if (id) {
      const def = ALL_EMOTES.find((e) => e.id === id);
      if (!def || (!def.loop && elapsed >= def.duration)) return;
      this.fadingEmote = id;
    }
    this.emoteId = id;
    this.emoteStart = performance.now() / 1000 - Math.max(0, elapsed);
  }

  get emote(): EmoteId | null {
    return this.emoteId;
  }

  setViewDistance(distanceSquared: number, detailDistance: number): void {
    const threshold = detailDistance - (this.distantDetail ? 2 : 0);
    const distant = distanceSquared > threshold ** 2;
    if (this.distantDetail === distant) return;
    this.distantDetail = distant;
    this.hatSlot.visible = this.bodySlot.visible = this.floatSlot.visible = !distant;
    for (const { mesh, near, far } of this.bodyParts) mesh.geometry = distant ? far : near;
  }

  updatePosition(dt: number): void {
    // Follow level transitions even when the pose is outside the camera view.
    this.root.position.set(this.position.x, this.hop.update(this.position.y, dt), this.position.z);
  }

  /** speed: world units / second this frame; used to blend walk animation. */
  animate(dt: number, t: number, velX: number, velZ: number): void {
    const speed = Math.hypot(velX, velZ);
    const targetWalk = Math.min(1, speed / 3);
    this.walk += (targetWalk - this.walk) * (1 - Math.exp(-dt * 10));
    const nowT = performance.now() / 1000;
    if (this.turn && nowT > this.turn.until) this.turn = null;
    if (speed > 0.15) {
      const targetFacing = Math.atan2(velX, velZ);
      let d = targetFacing - this.facing;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.facing += d * (1 - Math.exp(-dt * 12));
    } else if (this.danceBeat !== null) {
      this.facing -= Math.atan2(Math.sin(this.facing), Math.cos(this.facing)) * (1 - Math.exp(-dt * 10));
    } else if (this.turn) {
      let d = this.turn.yaw - this.facing;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.facing += d * (1 - Math.exp(-dt * 10));
    } else if (this.faceHint !== null) {
      let d = this.faceHint - this.facing;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.facing += d * (1 - Math.exp(-dt * 8));
    }
    this.walkPhase += dt * (6 + speed * 2.2);
    const w = this.walk;
    const s = Math.sin(this.walkPhase);
    const idle = Math.sin(t * 2.1 + this.idleSeed);

    // Base pose: walk cycle blended with idle breathing.
    const b = neutral(this.base);
    b.y = Math.abs(s) * 0.09 * w + idle * 0.012 * (1 - w);
    b.rz = s * 0.05 * w;
    b.legLx = s * 0.7 * w;
    b.legRx = -s * 0.7 * w;
    b.armLx = -s * 0.8 * w;
    b.armRx = s * 0.8 * w;
    b.armLz = -0.35 - idle * 0.04 * (1 - w);
    b.armRz = 0.35 + idle * 0.04 * (1 - w);
    b.headZ = idle * 0.04 * (1 - w);
    b.headX = -0.05 + Math.abs(s) * 0.05 * w;
    b.sy = 1 / (1 + idle * 0.012 * (1 - w));

    // One-shots end on their own. The jump pose also plays while moving.
    const et = nowT - this.emoteStart;
    if (this.emoteId) {
      const def = ALL_EMOTES.find((e) => e.id === this.emoteId)!;
      if (!def.loop && et >= def.duration - 0.15) this.emoteId = null;
    }
    const target = this.emoteId && (w < 0.35 || this.emoteId === 'jump') ? 1 : 0;
    this.emoteW += (target - this.emoteW) * (1 - Math.exp(-dt * 12));
    if (this.emoteW < 0.002 && !this.emoteId) this.fadingEmote = null;

    const out = b;
    if (this.fadingEmote && this.emoteW > 0.002) {
      const e = neutral(this.emo);
      emotePose(this.fadingEmote, et, e);
      // Keep long spins/flips from unwinding during blends.
      e.ry = Math.atan2(Math.sin(e.ry), Math.cos(e.ry));
      e.rx = Math.atan2(Math.sin(e.rx), Math.cos(e.rx));
      const k = this.emoteW;
      for (const key of POSE_KEYS) out[key] = b[key] + (e[key] - b[key]) * k;
    }
    if (this.danceBeat !== null) {
      // The next phrase arrives after the judging window. Wrap on the beat, not on packet arrival.
      const beat = this.danceBeat % 8;
      const style = this.danceCombo > 0 && this.danceCombo % 5 === 0 ? 'breakdance'
        : beat < 4 ? 'dance' : this.danceCombo % 2 ? 'rave' : 'robot';
      if (style !== this.danceStyle) {
        Object.assign(this.danceFrom, this.danceStyle ? this.previousDance : out);
        this.danceStyle = style;
        this.danceBlend = 0;
      }
      emotePose(style, style === 'breakdance' ? beat * BREAK_CYCLE / 8 : beat / 2, neutral(out));
      if (this.danceBlend < 1) {
        this.danceBlend = Math.min(1, this.danceBlend + dt / .16);
        const k = this.danceBlend ** 2 * (3 - 2 * this.danceBlend);
        for (const key of POSE_KEYS) {
          let delta = out[key] - this.danceFrom[key];
          if (key === 'ry' || key === 'rx') delta = Math.atan2(Math.sin(delta), Math.cos(delta));
          out[key] = this.danceFrom[key] + delta * k;
        }
      }
      Object.assign(this.previousDance, out);
    } else {
      this.danceStyle = '';
    }
    // Holding a drink: forearm up in front, like you're about to sip.
    if (this.drinkId && (!this.emoteId || this.emoteId === 'sit')) {
      const k = 1 - this.walk * 0.35;
      out.armRx = out.armRx + (-0.85 - out.armRx) * k;
      out.armRz = out.armRz + (0.12 - out.armRz) * k;
    }
    this.applyAction(out, nowT);
    const air = this.applyJump(out, nowT);
    // The blob shadow stays on the floor and shrinks as the body rises.
    this.shadow.scale.setScalar(1 - 0.4 * air);

    this.updatePosition(dt);
    this.applyPose(out);

    if (this.ring) this.ring.scale.setScalar(1 + Math.sin(t * 3) * 0.04);
    // Dizzy stars orbit the head while knocked out (and briefly after any hit).
    const dizzy = this.knockedOut || nowT - this.lastHitAt < 1.1;
    this.stars.visible = dizzy;
    if (dizzy) {
      this.headPivot.getWorldPosition(HEAD);
      this.root.worldToLocal(HEAD);
      this.stars.children.forEach((s, i) => {
        const a = nowT * 4 + (i / 3) * Math.PI * 2;
        s.position.set(HEAD.x + Math.cos(a) * 0.5, HEAD.y + 0.55 + Math.sin(a * 2) * 0.06, HEAD.z + Math.sin(a) * 0.5);
      });
    }
    if (!this.distantDetail) for (const u of this.accessoryUpdates) u(t, this.walk);
  }

  private applyPose(p: Pose): void {
    this.rig.rotation.set(p.rx, this.facing + p.ry, p.rz);
    // Rotations pivot at the feet. For floor moves (big tilt) keep the torso centred over the
    // avatar's spot instead, so a windmill spins in place rather than sweeping like a propeller.
    const tilt = Math.min(1, Math.max(0, (Math.abs(p.rz) + Math.abs(p.rx) - 0.4) / 0.6));
    if (tilt > 0) {
      TORSO.set(0, 0.8, 0).applyEuler(this.rig.rotation);
      this.rig.position.set(-TORSO.x * tilt, p.y, -TORSO.z * tilt);
    } else this.rig.position.set(0, p.y, 0);
    const breathe = 1 / p.sy;
    this.rig.scale.set(Math.sqrt(breathe), p.sy, Math.sqrt(breathe));
    this.legL.rotation.set(p.legLx, 0, p.legLz);
    this.legR.rotation.set(p.legRx, 0, p.legRz);
    this.armL.rotation.set(p.armLx, 0, p.armLz);
    this.armR.rotation.set(p.armRx, 0, p.armRz);
    // keep the cup upright whatever the arm does
    this.handProp.rotation.set(-p.armRx - p.rx, 0, -p.armRz);
    this.headPivot.rotation.set(p.headX, p.headY, p.headZ);
    if (p.ground > 0.001) {
      // Floor moves: put whatever is lowest (head, hand, hip) right on the floor.
      this.root.updateMatrixWorld(true);
      let bottom = Infinity;
      this.rig.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || m.userData.noGround) return; // halos, flames...
        const boxes = m.userData.partBoxes as THREE.Box3[] | undefined;
        if (boxes) {
          for (const box of boxes) bottom = Math.min(bottom, bottomY(box, m.matrixWorld));
          return;
        }
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        bottom = Math.min(bottom, bottomY(m.geometry.boundingBox!, m.matrixWorld));
      });
      const lowest = bottom - this.root.matrixWorld.elements[13];
      this.rig.position.y -= lowest * p.ground;
    }
  }

  dispose(): void {
    if (this.bubbleTimer) clearTimeout(this.bubbleTimer);
    this.label.remove();
    this.root.removeFromParent();
    for (const slot of [this.hatSlot, this.bodySlot, this.floatSlot]) slot.children.forEach(disposeObject);
    this.plush.dispose();
  }
}
