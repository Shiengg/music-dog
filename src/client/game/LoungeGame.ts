import { danceBeat, danceSpot, FLOOR, nearDance, type DanceState } from '../../shared/dance';
import { DanceFloor } from '../world/DanceFloor';
import { CARD_TABLE, cardSeats, nearCardTable } from '../../shared/cardLayout';
import { CARD_GAMES, type CardTableView } from '../../shared/cardTable';
import { CARD_TABLE_COLLIDERS, CardTableModel } from '../world/CardTableModel';
import * as THREE from 'three';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  atBar,
  atBarStool,
  watchSideAt,
  WATCH_SIDES,
  WATCH_SOFAS,
  type WatchSide,
  BAR,
  type Cheers,
  type DrinkId,
  DJ_SPOT,
  FIGHT,
  LIMITS,
  onStage,
  ROOM,
  STAGE,
  type DjFx,
  type EmoteId,
  type Hit,
  type Member,
  type QueueItem,
  type WatchStatus,
} from '../../shared/protocol';
import { sfx } from '../media/audio';
import { StageFx } from '../world/StageFx';
import { BurstFx } from '../world/BurstFx';
import { DRINK_COLOR } from '../entities/drinks';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { Loop } from '../../core/Loop';
import { AdaptiveResolution } from './AdaptiveResolution';
import { AvatarManager, type Seat } from '../entities/AvatarManager';
import { Bartender } from '../entities/Bartender';
import { nearPool, POOL } from '../../shared/pool';
import type { PoolPointAction } from '../world/poolAim';
import { POOL_COLLIDER, PoolTable } from '../world/PoolTable';
import { AVATAR_RADIUS, hit, nearestFree, resolveMove, type Box } from '../world/colliders';
import { SCREEN, WATCH_SCREENS, type LoungeBuild } from '../world/LoungeScene';
import { StageScreen } from '../world/StageScreen';
import type { StageVideo } from '../world/StageVideo';

const SPEED = 6;
export type GraphicsQuality = 'low' | 'medium' | 'high';
export type FrameRate = 30 | 60 | 90;
/** `minScale`: how far AdaptiveResolution may soften the picture before the preset counts as too heavy. */
const QUALITY = {
  low: { scale: 0.7, minScale: undefined, shadowSize: 0, avatarDetailDistance: 24 },
  // Slow GPUs keep the full lighting and shadows at a softer resolution before dropping to low.
  medium: { scale: 1, minScale: 0.75, shadowSize: 1024, avatarDetailDistance: 36 },
  // 1.25x, not the full Retina 2x: the room is fragment-bound, and with MSAA on the difference is hard to see.
  high: { scale: 1.25, minScale: undefined, shadowSize: 2048, avatarDetailDistance: Infinity },
} as const;
/** Pool view draws a cheap scene, so its table may stay sharper than the room. */
const POOL_MAX_SCALE = 1.5;
const MEDIUM_SHADOW_INTERVAL_MS = 1000 / 30;
/** Frame-rate cap while the room is only a backdrop behind the landing / join screens. */
const FPS_BACKDROP = 30;
/** Cinema mode, once the camera has settled: the view is the stage screen, which is a DOM iframe. */
const FPS_CINEMA = 15;
/** The window is open but another app has focus (music on, room on a side screen). */
const FPS_UNFOCUSED = 20;
/** Nothing has moved for IDLE_AFTER_MS: no input, camera motion, avatar movement or DJ effects. */
const FPS_IDLE = 30;
const IDLE_AFTER_MS = 2000;
/** Fraction of the track accent mixed into the ambient sky light, so avatars still pick up the stage colour. */
const HEMI_ACCENT = 0.3;
const HEMI_SKY = new THREE.Color('#a99cff');
/** Seconds the camera takes to glide between the follow view and the cinema framing. */
const CINEMA_BLEND_S = 0.9;
/** Third-person orbit camera. yaw 0 = behind the avatar looking at the stage (−z). */
const CAM = {
  pitchMin: -0.05,
  pitchMax: 1.2,
  // Raised, pulled-back follow cam: you see yourself plus the crowd around you and the whole screen.
  pitch: 0.5,
  distMin: 3,
  distMax: 38,
  dist: 17,
  /** Point the camera orbits (above the avatar's head). */
  targetY: 2.2,
  /** Extra upward tilt of the view, so the avatar sits low in frame and the giant screen fills the rest. */
  lookUp: 0.3,
  lookUpPortrait: 0.16,
  wallMargin: 0.35,
  dragSpeed: 0.005,
};

export type GameCallbacks = {
  onLocalMove(x: number, z: number): void;
  onLocalEmote(id: EmoteId | null): void;
  /** What E would do right now (null = nothing in reach), whether someone is in punching reach,
   *  and whether a jump is possible (not seated, knocked out or mid stage hop). */
  onPrompt(label: string | null, canPunch: boolean, canJump: boolean): void;
  onPunch(dir: number): void;
  /** Space: we jumped; the server relays it to everyone else. */
  onJump(): void;
  onDjClaim(): void;
  onDjLeave(): void;
  /** E at the bar: show the drinks menu. */
  onBarMenu(): void;
  onDance(): void;
  onCardMenu(): void;
  onPoolMenu(): void;
  onPoolPoint(x: number, z: number, action: PoolPointAction): void;
  /** C with a drink in hand: "1, 2, 3, dô!". */
  onCheers(): void;
  /** Cinema mode started (sat in a cinema seat) or ended. */
  onCinema?(on: boolean): void;
  /** Frames stay too slow even at the preset's lowest resolution (reported once per preset). */
  onStruggling?(): void;
};

/** Key-light offset from the followed point; the shadow frustum travels with the player. */
const KEY_OFFSET = new THREE.Vector3(16, 30, 22);
const SHADOW_HALF = 26;

type Interaction =
  | { kind: 'stand'; label: string }
  | { kind: 'bar'; label: string }
  | { kind: 'dance'; label: string }
  | { kind: 'cards'; label: string }
  | { kind: 'pool'; label: string }
  | { kind: 'sit'; label: string; seat: Seat }
  | { kind: 'stageUp'; label: string }
  | { kind: 'stageDown'; label: string }
  | { kind: 'djClaim'; label: string }
  | { kind: 'djLeave'; label: string };

/** Scripted hop between the floor and the stage. */
type Hop = { fromX: number; fromZ: number; toX: number; toZ: number; t: number; then?: () => void };

export class LoungeGame {
  readonly scene = new THREE.Scene();
  readonly pool = new PoolTable();
  readonly camera: THREE.PerspectiveCamera;
  readonly avatars = new AvatarManager();
  private readonly bartender = new Bartender();
  private readonly stageScreen: StageScreen;
  private readonly sofaScreens: Record<WatchSide, StageScreen>;
  private watchingSofa: WatchSide | null = null;
  private cinemaSurface = SCREEN;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly poolScene = new THREE.Scene();
  private poolBackdrop: THREE.WebGLRenderTarget | null = null;
  private readonly labelRenderer = new CSS2DRenderer();
  private readonly lounge: LoungeBuild;
  private readonly loop: Loop;
  private readonly keys = new Set<string>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly ndc = new THREE.Vector2();
  private readonly poolPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -POOL.height - POOL.radius * POOL.scale);
  private readonly poolPoint = new THREE.Vector3();
  private readonly floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly marker: THREE.Mesh;
  private key!: THREE.DirectionalLight;
  private rim!: THREE.DirectionalLight;
  private environment: THREE.WebGLRenderTarget | null = null;
  private quality: GraphicsQuality = 'medium';
  private hemi!: THREE.HemisphereLight;
  private readonly keyBasis = new THREE.Matrix4();
  private readonly keyBasisInv = new THREE.Matrix4();
  private interaction: Interaction | null = null;
  private promptLabel: string | null = null;
  private hop: Hop | null = null;
  private promptPunch = false;
  private nextPunchAt = 0;
  private promptJump = false;
  readonly fx = new StageFx();
  private readonly bursts = new BurstFx();
  /** Floating "3… 2… 1… DÔ!" over each toast, keyed by cheers id. */
  private readonly toasts = new Map<string, { obj: CSS2DObject; el: HTMLDivElement; endsAt: number; goneAt: number }>();
  private readonly strobe = new THREE.AmbientLight('#ffffff', 0);
  private selfId: string | null = null;
  private djId: string | null = null;
  private djLeaveSent = false;
  /** Knockback velocity from the last hit we took. */
  private readonly knock = new THREE.Vector2();
  private moveTarget: THREE.Vector3 | null = null;
  private yaw = 0;
  private pitch = CAM.pitch;
  private dist = CAM.dist;
  /** Smoothed distance actually used (shrinks when a wall is behind the camera). */
  private camDist = CAM.dist;
  private readonly camTarget = new THREE.Vector3(0, CAM.targetY, 4);
  private drag: { id: number; x: number; y: number; moved: boolean } | null = null;
  private readonly touches = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private lastSent = { x: NaN, z: NaN, at: 0 };
  private accent = new THREE.Color('#ff4fa3');
  private accentTarget = new THREE.Color('#ff4fa3');
  private elapsed = 0;
  inputEnabled = true;
  pokerExpanded = false;
  /** The seat we last sat on (cinema mode needs to know which). */
  private sitSeat: Seat | null = null;
  private readonly floor = new DanceFloor();
  private dance: DanceState | null = null;
  private dancing = false;
  private readonly cardModel = new CardTableModel();
  private cardSeat: ReturnType<typeof cardSeats>[number] | null = null;
  private cardChairs: Box[] = [];
  private cardLayout = '';
  private beforeCardCamera: { yaw: number; pitch: number; dist: number } | null = null;
  /** 0 = follow camera … 1 = cinema framing. */
  private cine = 0;
  private cineActive = false;
  /** Darkens everything around the screen in cinema mode (a hole with a huge shadow). */
  private readonly cineMask: HTMLDivElement;
  private cineMaskStyle = '';
  private readonly cinePos = new THREE.Vector3();
  /** Identity: looking straight down −z, square on to the screen. */
  private readonly cineQuat = new THREE.Quaternion();
  private readonly followQuat = new THREE.Quaternion();
  /** The follow camera's vertical fov, set by onResize. */
  private baseFov = 60;
  frameMs = 16;
  /** Smoothed interval between rendered frames (ms): the real frame rate, GPU included. */
  frameIntervalMs = 16;
  private resolution = new AdaptiveResolution(window.devicePixelRatio || 1);
  // Keep the table at least as sharp as the CSS viewport, even under sustained load.
  private readonly poolResolution = new AdaptiveResolution(window.devicePixelRatio || 1, POOL_MAX_SCALE, 500);
  private lastFrameAt = 0;
  private poolFocused = false;
  private poolPress: { id: number; x: number; y: number } | null = null;
  private nextShadowAt = 0;
  /** Idle detection (see FPS_IDLE): last time anything moved, and the camera pose we compare against. */
  private lastActiveAt = 0;
  private readonly lastCamPos = new THREE.Vector3();
  private readonly lastCamQuat = new THREE.Quaternion();
  private readonly lastLocalPos = new THREE.Vector3();
  private lastFpsLimit = 0;
  private struggleReported = false;
  /** Scratch vectors for the per-frame camera and walking maths. */
  private readonly camBack = new THREE.Vector3();
  private readonly shadowAnchor = new THREE.Vector3();
  private readonly walkFwd = new THREE.Vector3();
  private readonly walkRight = new THREE.Vector3();

  constructor(
    private readonly host: HTMLElement,
    private readonly video: StageVideo,
    private readonly cb: GameCallbacks,
    lounge: LoungeBuild,
    quality: GraphicsQuality,
    private frameRate: FrameRate,
  ) {
    // Layers: CSS3D (YouTube iframe) < WebGL canvas (transparent) < CSS2D labels < HTML UI.
    this.labelRenderer.domElement.className = 'layer-labels';
    const canvas = document.createElement('canvas');
    canvas.className = 'layer-webgl';
    canvas.setAttribute('aria-label', 'Phòng lounge 3D');
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.cineMask = document.createElement('div');
    this.cineMask.className = 'cine-mask';
    host.append(canvas, this.labelRenderer.domElement, this.cineMask);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene.environmentIntensity = 0.28;

    this.camera = new THREE.PerspectiveCamera(60, 1, 0.1, 200);

    this.lounge = lounge;
    this.scene.add(this.lounge.root, this.pool.root, this.cardModel.root, this.floor.root);
    this.lounge.colliders.push(POOL_COLLIDER, ...CARD_TABLE_COLLIDERS);
    this.setCardTable(null);
    this.addLights();

    this.stageScreen = new StageScreen();
    this.sofaScreens = {
      left: new StageScreen(WATCH_SCREENS.left),
      right: new StageScreen(WATCH_SCREENS.right),
    };
    this.scene.add(this.stageScreen.group);
    const frame = new THREE.MeshStandardMaterial({ color: '#191522', roughness: 0.65 });
    const cabinet = new THREE.MeshStandardMaterial({ color: '#36283c', roughness: 0.8 });
    for (const side of WATCH_SIDES) {
      const { x, y, z, width, height } = WATCH_SCREENS[side];
      const bezel = new THREE.Mesh(new THREE.BoxGeometry(width + 0.24, height + 0.24, 0.18), frame);
      bezel.position.set(x, y, z - 0.13);
      const stand = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.48, 0.8), cabinet);
      stand.position.set(x, 0.24, z - 0.14);
      const pole = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.2, 0.24), frame);
      pole.position.set(x, 0.94, z - 0.24);
      this.scene.add(this.sofaScreens[side].group, bezel, stand, pole);
      this.lounge.colliders.push({ minX: x - 1.4, maxX: x + 1.4, minZ: z - 0.6, maxZ: z + 0.27 });
    }
    this.setWatchScreens(null, null, { viewers: 0, item: null });

    this.scene.add(this.avatars.group, this.bartender.root);
    this.avatars.seats = this.lounge.seats;
    this.scene.add(this.fx.group, this.strobe, this.bursts.mesh);

    this.marker = new THREE.Mesh(
      new THREE.RingGeometry(0.22, 0.32, 32),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false }),
    );
    this.marker.rotation.x = -Math.PI / 2;
    this.marker.position.y = 0.03;
    this.scene.add(this.marker);

    this.loop = new Loop(
      (dt, t) => this.update(dt, t),
      () => this.render(),
      () => this.maxFps(),
    );

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', this.clearPoolBackdrop);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKeyDown);
    for (const type of ['pointerdown', 'wheel'] as const) canvas.addEventListener(type, this.wake, { passive: true });
    window.addEventListener('keydown', this.wake);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('resize', this.onResize);
    this.setQuality(quality);
  }

  setFrameRate(frameRate: FrameRate): void {
    this.frameRate = frameRate;
  }

  setQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    const { scale, minScale } = QUALITY[quality];
    this.resolution = new AdaptiveResolution(window.devicePixelRatio || 1, scale, 2000, minScale);
    this.struggleReported = false;
    this.applyQuality();
    this.onResize();
  }

  private get activeQuality(): GraphicsQuality {
    return this.poolFocused ? 'low' : this.quality;
  }

  private get activeResolution(): AdaptiveResolution {
    return this.poolFocused ? this.poolResolution : this.resolution;
  }

  private applyQuality(): void {
    const quality = this.activeQuality;
    const { shadowSize } = QUALITY[quality];
    // The lower-cost lighting omits the environment map and fill lights.
    this.renderer.toneMappingExposure = this.poolFocused ? 1.6 : 1.15;
    this.renderer.shadowMap.enabled = shadowSize > 0;
    if (shadowSize > 0 && this.key.shadow.mapSize.x !== shadowSize) {
      this.key.shadow.map?.dispose();
      this.key.shadow.map = null;
      this.key.shadow.mapSize.set(shadowSize, shadowSize);
    }
    const low = quality === 'low';
    if (!low && !this.environment) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const room = new RoomEnvironment();
      this.environment = pmrem.fromScene(room, 0.04);
      room.dispose();
      pmrem.dispose();
    }
    this.renderer.shadowMap.needsUpdate = !low;
    this.nextShadowAt = 0;
    this.scene.environment = low ? null : this.environment!.texture;
    this.rim.visible = !low;
    this.fx.group.visible = !low;
    if (low) this.bursts.mesh.visible = false;
    this.lounge.bakedShading.visible = low;
  }

  start(): void {
    this.onResize();
    this.loop.start();
  }

  suspend(): void {
    this.loop.stop();
    this.inputEnabled = false;
    this.clearKeys();
    this.moveTarget = null;
    this.drag = null;
    this.touches.clear();
    this.pinchDist = 0;
    this.hop = null;
    this.knock.set(0, 0);
    this.interaction = null;
    this.promptLabel = null;
    this.promptPunch = false;
    this.promptJump = false;
    this.cb.onPrompt(null, false, false);
    if (this.cineActive) this.cb.onCinema?.(false);
    this.cineActive = false;
    this.cine = 0;
    this.setMask('');
    this.avatars.dispose();
  }

  setSelf(member: Member): void {
    if (this.selfId !== member.id) {
      this.cardSeat = null;
      this.beforeCardCamera = null;
    }
    this.selfId = member.id;
    this.avatars.setSelf(member);
    if (member.hp === 0) this.avatars.local?.playHit(FIGHT.koMs / 1000);
    if (member.emote) {
      const elapsed = Math.max(0, (this.avatars.serverNow() - member.emote.at) / 1000);
      this.avatars.local?.setEmote(member.emote.id, elapsed);
    }
    // Start behind the avatar, facing the stage.
    this.yaw = 0;
    this.pitch = CAM.pitch;
    this.camTarget.set(member.x, CAM.targetY, member.z);
    this.camDist = this.dist;
  }

  setDance(state: DanceState | null, self: string): void {
    for (const p of this.dance?.players ?? []) {
      const avatar = this.avatars.byId(p.id);
      if (avatar) avatar.danceBeat = null;
    }
    this.dance = state;
    this.floor.sync(state);
    const player = state?.players.find(p => p.id === self);
    if (this.dancing === !!player) return;
    this.dancing = !!player;
    this.clearKeys();
    this.moveTarget = null;
    this.knock.set(0, 0);
    if (player && this.avatars.local) {
      const spot = danceSpot(player.slot);
      this.avatars.local.position.set(spot.x, 0, spot.z);
      this.avatars.local.setEmote(null);
    }
  }

  setCardTable(view: CardTableView | null): void {
    this.cardModel.sync(view);
    const mode = view?.mode ?? 'poker';
    const count = view?.capacity ?? CARD_GAMES.poker.min;
    const layoutKey = mode + count;
    const layout = cardSeats(mode, count);
    if (this.cardLayout !== layoutKey) {
      this.cardLayout = layoutKey;
      for (const chair of this.cardChairs) {
        const index = this.lounge.colliders.indexOf(chair);
        if (index >= 0) this.lounge.colliders.splice(index, 1);
      }
      this.cardChairs = [...this.cardModel.chairColliders];
      this.lounge.colliders.push(...this.cardChairs);
    }
    this.avatars.cardSeats = layout;
    const local = this.avatars.local;
    const seat = view?.ownSeat == null ? null : layout[view.ownSeat];
    const before = this.cardSeat;
    this.cardSeat = seat;
    if (!local) return;
    if (seat && (local.emote !== 'sit' || seat.x !== before?.x || seat.z !== before?.z)) {
      this.moveTarget = null;
      this.hop = null;
      this.knock.set(0, 0);
      this.sitSeat = seat;
      local.position.set(seat.x, seat.y, seat.z);
      local.setEmote('sit');
      this.beforeCardCamera ??= { yaw: this.yaw, pitch: this.pitch, dist: this.dist };
      this.yaw = Math.atan2(seat.x - CARD_TABLE.x, seat.z - CARD_TABLE.z);
      this.pitch = 0.69;
      this.dist = 7.3;
      this.interaction = { kind: 'cards', label: 'Bàn bài ♠' };
      this.promptLabel = this.interaction.label;
      this.promptPunch = this.promptJump = false;
      this.cb.onPrompt(this.promptLabel, false, false);
    } else if (!seat && before) {
      this.sitSeat = null;
      local.position.set(before.exitX, 0, before.exitZ);
      local.setEmote(null);
      if (this.beforeCardCamera) {
        this.yaw = this.beforeCardCamera.yaw;
        this.pitch = this.beforeCardCamera.pitch;
        this.dist = this.beforeCardCamera.dist;
        this.beforeCardCamera = null;
      }
    }
  }

  setItem(item: QueueItem | null): void {
    this.screen.setItem(item);
    if (!item) {
      this.accentTarget.set('#ff4fa3');
      document.documentElement.style.removeProperty('--accent');
      return;
    }
    void dominantColor(item.thumbnail).then((c) => {
      if (!c) return;
      this.accentTarget.copy(c);
      document.documentElement.style.setProperty('--accent', `#${c.getHexString()}`);
    });
  }

  get screen(): StageScreen {
    return this.watchingSofa ? this.sofaScreens[this.watchingSofa] : this.stageScreen;
  }

  setWatchScreens(watching: WatchSide | null, stageItem: QueueItem | null, status: WatchStatus, stageViewers = 0): void {
    this.watchingSofa = watching;
    if (watching) this.stageScreen.setPreview(stageItem, 'Sân khấu chính', `${stageViewers} đang xem`);
    for (const side of WATCH_SIDES) {
      if (side === watching) continue;
      const preview = status.sides?.[side] ?? (side === 'right' ? status : undefined);
      this.sofaScreens[side].setPreview(preview?.item ?? null, WATCH_SOFAS[side].label,
        `${preview?.viewers ?? 0} đang xem · E để ngồi xem`);
    }
  }

  leaveWatchSeat(): boolean {
    const local = this.avatars.local;
    if (!local || local.emote !== 'sit' || !watchSideAt(local.position.x, local.position.z)) return false;
    this.getUp();
    return true;
  }

  /** Play an emote on our own avatar right away; the server relays it to everyone else. */
  playEmote(id: EmoteId | null): void {
    const local = this.avatars.local;
    if (!local || this.hop) return;
    if (id === 'jump' && (local.knockedOut || local.emote === 'jump')) return;
    if (this.cardSeat) return;
    if (id !== 'jump') this.moveTarget = null;
    if (local.emote === 'sit' && id !== 'sit') {
      this.standUp(); // animate next to the sofa
      if (id === 'jump') this.flushPosition();
    }
    local.setEmote(id);
    this.cb.onLocalEmote(id);
  }

  /** E: sit / stand up / hop onto or off the stage, whichever is in reach. */
  interact(): void {
    const local = this.avatars.local;
    const it = this.interaction;
    if (!local || !it || this.hop) return;
    this.moveTarget = null;
    const p = local.position;
    switch (it.kind) {
      case 'dance':
        this.flushPosition();
        this.clearKeys();
        this.cb.onDance();
        return;
      case 'cards':
        this.flushPosition();
        this.clearKeys();
        this.cb.onCardMenu();
        return;
      case 'pool':
        this.flushPosition();
        this.clearKeys();
        this.cb.onPoolMenu();
        return;
      case 'bar':
        this.cb.onBarMenu();
        return;
      case 'stand':
        this.getUp();
        return;
      case 'sit':
        if (local.emote) {
          local.setEmote(null);
          this.cb.onLocalEmote(null);
        }
        p.x = it.seat.x;
        p.z = it.seat.z;
        this.sitSeat = it.seat;
        this.flushPosition(); // the server cancels emotes on movement: send the move before the pose
        local.setEmote('sit');
        this.cb.onLocalEmote('sit');
        if (atBarStool(p.x, p.z)) this.bartender.greet(local, this.camera);
        return;
      case 'stageUp': {
        const x = Math.min(STAGE.maxX - 1.2, Math.max(STAGE.minX + 1.2, p.x));
        const to = this.freeOn(this.lounge.stageColliders, x, STAGE.maxZ - 1.6, true);
        // On stage: turn to the crowd and go wild.
        this.startHop(to.x, to.z, () => {
          local.setEmote('rave');
          this.cb.onLocalEmote('rave');
        });
        return;
      }
      case 'stageDown': {
        const to = nearestFree(this.lounge.colliders, p.x, STAGE.maxZ + 1.3);
        this.startHop(to.x, to.z);
        return;
      }
      case 'djClaim':
        this.djLeaveSent = false;
        this.flushPosition(); // the server checks we are at the decks: make sure it has our latest spot
        this.cb.onDjClaim(); // the server answers with dj:update → setDj()
        return;
      case 'djLeave':
        this.leaveDj();
        return;
    }
  }

  /** F: throw a punch the way we are facing. The server decides who (if anyone) it lands on. */
  punch(): void {
    const now = performance.now();
    if (now < this.nextPunchAt) return;
    this.flushPosition(); // hit tests run on server positions
    const local = this.avatars.local;
    if (!local || this.hop || local.knockedOut || local.emote === 'sit' || !this.inputEnabled) return;
    if (this.isDj()) return;
    if (local.emote) {
      local.setEmote(null);
      this.cb.onLocalEmote(null);
    }
    this.nextPunchAt = now + FIGHT.cooldownMs;
    local.playPunch();
    sfx.whoosh(0.7);
    this.cb.onPunch(local.heading);
  }

  /** Space: jump. Walking carries on underneath; a dance stops (like moving does). */
  jump(): void {
    const local = this.avatars.local;
    if (!local || this.hop || !this.inputEnabled || local.emote === 'sit') return;
    if (!local.playJump()) return;
    local.onLand ??= () => sfx.land(0.5);
    if (local.emote) {
      local.setEmote(null);
      this.cb.onLocalEmote(null);
    }
    this.cb.onJump();
  }

  // ---------- bar ----------

  /** The server has confirmed a drink was poured for the local player. */
  drinkServed(): void {
    const guest = this.avatars.local;
    if (guest) this.bartender.serve(guest, this.camera);
  }

  /** C / 🍻 button: start or join a toast (needs a drink in hand). */
  cheers(): void {
    const local = this.avatars.local;
    if (!local?.drink || local.knockedOut) return;
    this.flushPosition(); // the server groups people by where they stand
    this.cb.onCheers();
  }

  /** A toast is counting down (`msLeft` until "dô"). */
  cheersCountdown(c: Cheers, msLeft: number): void {
    let t = this.toasts.get(c.id);
    if (!t) {
      const el = document.createElement('div');
      el.className = 'cheers-count';
      const obj = new CSS2DObject(el);
      obj.position.set(c.x, 3.1, c.z);
      this.scene.add(obj);
      t = { obj, el, endsAt: 0, goneAt: Infinity };
      this.toasts.set(c.id, t);
    }
    t.endsAt = performance.now() + msLeft;
    t.el.dataset.n = String(c.members.length);
  }

  /** "DÔ!": glasses up, clink, foam. */
  cheersGo(c: Cheers): void {
    this.cheersCountdown(c, 0);
    const t = this.toasts.get(c.id)!;
    t.goneAt = performance.now() + 1600;
    const participants = c.members.length + Number(!!c.bartender);
    t.el.textContent = participants > 1 ? 'DÔ! 🍻' : '🍺…';
    t.el.classList.add('go');
    this.avatars.cheers(c);
    if (c.bartender) {
      const guest = this.avatars.byId(c.members[0]);
      if (guest?.drink) {
        this.bartender.cheers(guest, guest.drink, this.camera, c.members[0] === this.selfId);
        guest.faceTowards(this.bartender.root.position.x, this.bartender.root.position.z, 1.6);
      }
    }
    const local = this.avatars.local;
    const d = local ? Math.hypot(local.position.x - c.x, local.position.z - c.z) : 0;
    const vol = Math.max(0, 1 - d / 26);
    // the glasses meet ~0.3 s into the raise
    setTimeout(() => {
      sfx.clink(vol, participants);
      if (participants < 2) return;
      const colors = c.members
        .map((id) => this.avatars.byId(id)?.drink)
        .filter((x): x is DrinkId => !!x)
        .map((x) => DRINK_COLOR[x]);
      if (this.activeQuality !== 'low') {
        this.bursts.burst(new THREE.Vector3(c.x, 2.3, c.z), [...colors, '#fffaf0', '#fffaf0'], 26 + participants * 8);
      }
    }, 320);
  }

  /** Someone's drink got knocked out of their hand. */
  spill(memberId: string, drink: DrinkId | null): void {
    const a = this.avatars.byId(memberId);
    if (!a) return;
    const color = DRINK_COLOR[drink ?? 'beer'];
    if (this.activeQuality !== 'low') {
      this.bursts.burst(new THREE.Vector3(a.position.x, a.position.y + 1.1, a.position.z), [color, color, '#ffffff'], 30, false);
    }
    const local = this.avatars.local;
    const d = local ? Math.hypot(local.position.x - a.position.x, local.position.z - a.position.z) : 0;
    sfx.splash(Math.max(0, 1 - d / 22));
  }

  private updateToasts(): void {
    const now = performance.now();
    for (const [id, t] of this.toasts) {
      if (now > t.goneAt) {
        t.obj.removeFromParent();
        t.el.remove();
        this.toasts.delete(id);
        continue;
      }
      if (t.el.classList.contains('go')) continue;
      const left = Math.ceil((t.endsAt - now) / 1000);
      const text = left >= 1 ? `${Math.max(1, 4 - left)}…` : 'DÔ! 🍻';
      if (t.el.textContent !== text) {
        t.el.textContent = text;
        t.el.classList.remove('tick');
        void t.el.offsetWidth; // restart the pop animation
        t.el.classList.add('tick');
      }
      // a countdown the server dropped (everyone left) doesn't hang around
      if (now > t.endsAt + 2500) t.goneAt = now;
    }
  }

  /** Server verdict for a punch: animate the victim, knock us back if it was us. */
  onHit(h: Hit): void {
    this.avatars.hit(h);
    const victim = this.avatars.byId(h.victimId);
    const local = this.avatars.local;
    if (victim && local) {
      const d = Math.hypot(victim.position.x - local.position.x, victim.position.z - local.position.z);
      const vol = Math.max(0, 1 - d / 22);
      sfx.punch(vol, h.damage > 0);
      if (h.ko) sfx.bell(Math.max(0.3, vol));
    }
    if (h.victimId === this.selfId && local) {
      this.moveTarget = null;
      if (local.emote) {
        local.setEmote(null);
        this.cb.onLocalEmote(null);
      }
      const power = h.ko ? 7 : h.damage > 0 ? 5 : 6.5;
      this.knock.set(h.dirX * power, h.dirZ * power);
    }
  }

  setDj(djId: string | null): void {
    const was = this.isDj();
    this.djId = djId;
    this.avatars.setDj(djId);
    const local = this.avatars.local;
    if (!local) return;
    if (this.isDj() && !was) {
      // Take the decks: step behind the booth, face the crowd and start mixing.
      this.moveTarget = null;
      local.position.x = DJ_SPOT.x;
      local.position.z = DJ_SPOT.z;
      this.flushPosition();
      local.setEmote('dj');
      this.cb.onLocalEmote('dj');
    } else if (!this.isDj() && was && local.emote === 'dj') {
      local.setEmote(null);
      this.cb.onLocalEmote(null);
    }
  }

  private isDj(): boolean {
    return !!this.selfId && this.djId === this.selfId;
  }

  private leaveDj(): void {
    if (this.djLeaveSent || !this.isDj()) return;
    this.djLeaveSent = true;
    this.cb.onDjLeave();
  }

  /** A DJ effect fired (by anyone who is DJ). */
  playFx(fx: DjFx): void {
    if (fx === 'airhorn') {
      sfx.airhorn(0.9);
      return;
    }
    if (this.activeQuality !== 'low') this.fx.trigger(fx, this.elapsed);
  }

  private startHop(toX: number, toZ: number, then?: () => void): void {
    const local = this.avatars.local!;
    if (local.emote) {
      local.setEmote(null);
      this.cb.onLocalEmote(null);
    }
    this.hop = { fromX: local.position.x, fromZ: local.position.z, toX, toZ, t: 0, then };
  }

  private standUp(): void {
    const local = this.avatars.local;
    if (!local) return;
    const seat = this.avatars.nearestSeat(local.position.x, local.position.z, 1);
    const f = seat?.facing ?? 0;
    const free = nearestFree(this.lounge.colliders, local.position.x + Math.sin(f) * 1.35, local.position.z + Math.cos(f) * 1.35);
    local.position.x = free.x;
    local.position.z = free.z;
  }

  /** Send our position now instead of waiting for the 10 Hz tick. */
  flushPosition(): void {
    const p = this.avatars.local?.position;
    if (!p) return;
    this.lastSent = { x: p.x, z: p.z, at: performance.now() };
    this.cb.onLocalMove(p.x, p.z);
  }

  /** Free spot for standing on the stage (or the floor), clamped to that area. */
  private freeOn(list: Box[], x: number, z: number, stage: boolean): { x: number; z: number } {
    const c = stage ? clampStage(x, z) : { x, z };
    if (!hit(list, c.x, c.z)) return c;
    for (let ring = 1; ring <= 12; ring++) {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const q = clampStage(c.x + Math.cos(a) * ring * 0.4, c.z + Math.sin(a) * ring * 0.4);
        if (!hit(list, q.x, q.z)) return q;
      }
    }
    return c;
  }

  private findInteraction(): Interaction | null {
    const local = this.avatars.local;
    if (!local || this.hop || local.knockedOut) return null;
    const p = local.position;
    const order = { kind: 'bar', label: 'Gọi đồ uống 🍹' } as const;
    // On a bar stool, E orders (walk off to stand up); at the counter too.
    if (this.cardSeat) return { kind: 'cards', label: 'Bàn bài ♠' };
    if (local.emote === 'sit') return atBar(p.x, p.z) ? order : { kind: 'stand', label: 'Đứng dậy' };
    if (atBar(p.x, p.z) && p.x > BAR.counterX - 3.7) return order;
    if (this.isDj()) return { kind: 'djLeave', label: 'Rời bàn DJ' };
    if (onStage(p.x, p.z)) {
      if (!this.djId && Math.hypot(p.x - DJ_SPOT.x, p.z - DJ_SPOT.z) < 3) return { kind: 'djClaim', label: 'Làm DJ 🎧' };
      return { kind: 'stageDown', label: 'Xuống sân khấu' };
    }
    if (p.z < STAGE.maxZ + 2.6 && p.x > STAGE.minX - 0.5 && p.x < STAGE.maxX + 0.5) return { kind: 'stageUp', label: 'Lên sân khấu quẩy' };
    if (nearDance(p.x, p.z)) return { kind: 'dance', label: 'Vào sàn nhảy ♫' };
    if (nearCardTable(p.x, p.z)) return { kind: 'cards', label: 'Bàn bài ♠' };
    if (nearPool(p.x, p.z)) return { kind: 'pool', label: 'Bi-a 8 bóng' };
    const seat = this.avatars.nearestSeat(p.x, p.z, 4, true); // coffee tables sit in front of most sofas
    if (seat) {
      const label = seat.cinema ? 'Xem phim' : watchSideAt(seat.x, seat.z) ? 'Xem TV cùng nhóm' : 'Ngồi';
      return { kind: 'sit', label, seat };
    }
    return null;
  }

  /** Where our ears are: the avatar's head, facing where the camera looks. */
  listenerPose(): { x: number; y: number; z: number; fx: number; fz: number } | null {
    const local = this.avatars.local;
    if (!local) return null;
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    const len = Math.hypot(dir.x, dir.z) || 1;
    return { x: local.position.x, y: local.position.y + 1.6, z: local.position.z, fx: dir.x / len, fz: dir.z / len };
  }

  /** Map a client point to the floor and walk there. */
  walkToScreenPoint(clientX: number, clientY: number): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const hitPoint = new THREE.Vector3();
    const local = this.avatars.local;
    if (!local || this.hop || this.cardSeat) return;
    const up = onStage(local.position.x, local.position.z);
    const h = up ? STAGE.height : 0;
    this.floorPlane.constant = -h;
    if (!this.raycaster.ray.intersectPlane(this.floorPlane, hitPoint)) return;
    const free = up
      ? this.freeOn(this.lounge.stageColliders, hitPoint.x, hitPoint.z, true)
      : nearestFree(this.lounge.colliders, hitPoint.x, hitPoint.z);
    this.moveTarget = new THREE.Vector3(free.x, 0, free.z);
    this.marker.position.set(free.x, h + 0.03, free.z);
    (this.marker.material as THREE.MeshBasicMaterial).opacity = 0.9;
    this.marker.scale.setScalar(1.6);
  }

  private addLights(): void {
    const hemi = new THREE.HemisphereLight(HEMI_SKY, '#3a1f2a', 0.85);
    this.hemi = hemi;
    this.scene.add(hemi);
    const key = new THREE.DirectionalLight('#ffd9b8', 1.5);
    key.position.copy(KEY_OFFSET);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const sc = key.shadow.camera;
    sc.left = -SHADOW_HALF;
    sc.right = SHADOW_HALF;
    sc.top = SHADOW_HALF;
    sc.bottom = -SHADOW_HALF;
    sc.near = 1;
    sc.far = 110;
    this.key = key;
    this.scene.add(key.target);
    // Light-space basis, used to snap the moving shadow frustum to whole texels (no shimmering).
    this.keyBasis.lookAt(KEY_OFFSET.clone().normalize(), new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
    this.keyBasisInv.copy(this.keyBasis).invert();
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.03;
    key.shadow.radius = 4;
    this.scene.add(key);
    const poolKey = new THREE.DirectionalLight(key.color, key.intensity);
    poolKey.position.copy(KEY_OFFSET);
    this.poolScene.add(hemi.clone(), poolKey);
    const rim = new THREE.DirectionalLight('#7b6cff', 0.6);
    rim.position.set(-10, 8, -12);
    this.rim = rim;
    this.scene.add(rim);
  }

  /** Distance from `from` along `dir` until the ray leaves the room box (minus a margin). */
  private roomExit(from: THREE.Vector3, dir: THREE.Vector3): number {
    const m = CAM.wallMargin;
    const lo = [ROOM.minX + m, 0.3, ROOM.minZ + m];
    const hi = [ROOM.maxX - m, ROOM.height - m, ROOM.maxZ - m];
    const o = [from.x, from.y, from.z];
    const d = [dir.x, dir.y, dir.z];
    let t = Infinity;
    for (let i = 0; i < 3; i++) {
      if (d[i] > 1e-6) t = Math.min(t, (hi[i] - o[i]) / d[i]);
      else if (d[i] < -1e-6) t = Math.min(t, (lo[i] - o[i]) / d[i]);
    }
    return Math.max(0, t);
  }

  private updateCamera(dt: number): void {
    const local = this.avatars.local;
    if (local) {
      const k = 1 - Math.exp(-dt * 10);
      const ahead = this.cardSeat ? 1.35 : 0;
      const facing = this.cardSeat?.facing ?? 0;
      this.camTarget.x += (local.position.x + Math.sin(facing) * ahead - this.camTarget.x) * k;
      this.camTarget.z += (local.position.z + Math.cos(facing) * ahead - this.camTarget.z) * k;
      this.camTarget.y += ((this.cardSeat ? CARD_TABLE.height : CAM.targetY + local.position.y) - this.camTarget.y) * k;
    }
    const cp = Math.cos(this.pitch);
    const back = this.camBack.set(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
    // Don't let the camera leave the room: pull it in along the view ray instead.
    const allowed = Math.min(this.dist, this.roomExit(this.camTarget, back));
    // Pull in fast, ease back out slowly (avoids popping when brushing past a wall).
    const rate = allowed < this.camDist ? 18 : 4;
    this.camDist += (allowed - this.camDist) * (1 - Math.exp(-dt * rate));
    this.camDist = Math.min(this.camDist, allowed);
    this.camera.position.copy(this.camTarget).addScaledVector(back, this.camDist);
    // Shadows follow the player: centre the key light's frustum a little ahead of the camera target.
    if (this.renderer.shadowMap.enabled) {
      const anchor = this.shadowAnchor.set(this.camTarget.x - back.x * 6, 0, this.camTarget.z - back.z * 6);
      anchor.applyMatrix4(this.keyBasisInv);
      const texel = (2 * SHADOW_HALF) / this.key.shadow.mapSize.x;
      anchor.x = Math.round(anchor.x / texel) * texel;
      anchor.y = Math.round(anchor.y / texel) * texel;
      anchor.applyMatrix4(this.keyBasis);
      this.key.target.position.copy(anchor);
      this.key.position.copy(anchor).add(KEY_OFFSET);
    }
    this.camera.lookAt(this.camTarget);
    if (!this.cardSeat) this.camera.rotateX(this.camera.aspect < 1 ? CAM.lookUpPortrait : CAM.lookUp);
    // When pressed against a wall the camera ends up inside our own head: hide it.
    if (local) local.root.visible = this.camDist > 1.3;
  }

  /** True while the camera frames the stage screen or sofa TV. */
  get cinema(): boolean {
    return this.cineActive;
  }

  private currentCinemaSurface(): typeof SCREEN | null {
    const local = this.avatars.local;
    const seat = this.sitSeat;
    if (!local || local.emote !== 'sit' || this.hop) return null;
    const { x, z } = local.position;
    if (this.watchingSofa && watchSideAt(x, z) === this.watchingSofa) return WATCH_SCREENS[this.watchingSofa];
    if (seat?.cinema && Math.hypot(x - seat.x, z - seat.z) < 0.5) return SCREEN;
    return null;
  }

  /** Glide between the follow camera (already placed by updateCamera) and the cinema framing. */
  private updateCinema(dt: number): void {
    const surface = this.currentCinemaSurface();
    const want = surface !== null;
    if (surface) this.cinemaSurface = surface;
    if (want !== this.cineActive) {
      this.cineActive = want;
      this.cb.onCinema?.(want);
    }
    const before = this.cine;
    this.cine = want ? Math.min(1, this.cine + dt / CINEMA_BLEND_S) : Math.max(0, this.cine - dt / CINEMA_BLEND_S);
    this.avatars.group.visible = this.cine < 1;
    // Nothing that casts a shadow is in view while framed on the screen: skip the shadow pass.
    if (before === 1 && this.cine < 1) this.renderer.shadowMap.needsUpdate = true;
    if (this.cine <= 0) {
      this.setMask('');
      return;
    }
    const k = this.cine * this.cine * (3 - 2 * this.cine);
    const rect = this.cinemaFraming(this.cinePos);
    this.followQuat.copy(this.camera.quaternion);
    this.camera.position.lerp(this.cinePos, k);
    this.camera.quaternion.slerpQuaternions(this.followQuat, this.cineQuat, k);
    // The mask fades in over the second half of the glide, once the screen is nearly in place.
    const fade = Math.max(0, (this.cine - 0.5) * 2);
    this.setMask(
      `opacity:${fade.toFixed(2)};left:${rect.x.toFixed(1)}px;top:${rect.y.toFixed(1)}px;` +
        `width:${rect.w.toFixed(1)}px;height:${rect.h.toFixed(1)}px`,
    );
  }

  private setMask(style: string): void {
    if (style === this.cineMaskStyle) return;
    this.cineMaskStyle = style;
    this.cineMask.style.cssText = style;
    this.cineMask.classList.toggle('on', style !== '');
  }

  /**
   * Where the camera goes to see the selected screen square on, as large as the window allows
   * (16:9 inside the window, edge to edge on the tighter side). Returns where the picture lands,
   * in px, for the mask that blacks out the room around it.
   */
  private cinemaFraming(out: THREE.Vector3): { x: number; y: number; w: number; h: number } {
    const w = this.host.clientWidth || window.innerWidth;
    const h = this.host.clientHeight || window.innerHeight;
    const ty = Math.tan(THREE.MathUtils.degToRad(this.baseFov) / 2);
    const tx = ty * (w / h);
    const screen = this.cinemaSurface;
    const d = Math.min(Math.max(screen.width / 2 / tx, screen.height / 2 / ty), ROOM.maxZ - 1 - screen.z);
    out.set(screen.x, screen.y, screen.z + d);
    const sw = (screen.width / (2 * d * tx)) * w;
    const sh = (screen.height / (2 * d * ty)) * h;
    return { x: (w - sw) / 2, y: (h - sh) / 2, w: sw, h: sh };
  }

  /** E / Esc / walking: leave the seat. */
  private getUp(): void {
    const local = this.avatars.local;
    if (!local || local.emote !== 'sit') return;
    this.standUp();
    this.flushPosition();
    local.setEmote(null);
    this.cb.onLocalEmote(null);
  }

  private update(dt: number, t: number): void {
    const start = performance.now();
    this.pool.update(start);
    this.cardModel.update(start);
    const round = this.dance?.round;
    const beat = round ? Math.max(0, danceBeat(round, this.avatars.serverNow())) : null;
    this.floor.update(beat, t);
    if (this.dance) for (const p of this.dance.players) {
      const avatar = this.avatars.byId(p.id);
      if (avatar) {
        avatar.danceBeat = beat;
        avatar.danceCombo = p.combo;
      }
    }
    this.elapsed = t;
    this.updateLocal(dt);
    this.avatars.updateLocal(dt, t);
    if (!this.poolFocused) {
      this.updateCamera(dt);
      this.updateCinema(dt);
      if (this.dancing) {
        const portrait = this.camera.aspect < 1;
        this.camera.position.set(FLOOR.x, portrait ? 5.8 : 4.2, FLOOR.z + (portrait ? 10 : 8.6));
        this.camera.lookAt(FLOOR.x, portrait ? -.85 : .35, FLOOR.z);
        if (this.avatars.local) this.avatars.local.root.visible = true;
      }
    }
    if (!this.poolFocused) {
      const detailDistance = QUALITY[this.quality].avatarDetailDistance;
      this.avatars.updateRemotes(dt, t, this.camera, detailDistance);
      this.bartender.update(dt, t, this.camera, detailDistance);
    }
    this.lounge.update(t);
    if (this.activeQuality !== 'low') {
      this.fx.update(dt, t);
      this.bursts.update(dt);
    }
    this.updateToasts();

    // click marker fade
    const mm = this.marker.material as THREE.MeshBasicMaterial;
    mm.opacity = Math.max(0, mm.opacity - dt * 1.4);
    this.marker.scale.setScalar(Math.max(1, this.marker.scale.x - dt * 2));

    // accent colour drift + gentle pulse (decorative: cross-origin iframes expose no audio data)
    this.accent.lerp(this.accentTarget, 1 - Math.exp(-dt * 1.5));
    const pulse = 0.85 + Math.sin(t * 2.2) * 0.15;
    const { leds, pools } = this.lounge.accent;
    const rainbow = t < this.fx.rainbowUntil;
    pools.forEach((m, i) => {
      const { hueOffset, opacity } = m.userData as { hueOffset: number; opacity: number };
      // DJ "colors": every stage light runs through the rainbow
      if (rainbow) m.color.setHSL((t * 0.35 + i * 0.25) % 1, 0.9, 0.6);
      else m.color.copy(this.accent).offsetHSL(hueOffset, 0, 0);
      m.opacity = opacity * (0.7 + pulse * 0.3);
    });
    for (const l of leds) {
      if (rainbow) l.emissive.setHSL((t * 0.5) % 1, 1, 0.5);
      else l.emissive.copy(this.accent);
    }
    this.hemi.color.copy(HEMI_SKY).lerp(rainbow ? pools[0].color : this.accent, HEMI_ACCENT);
    // DJ strobe: hard white flashes at ~10 Hz
    const strobing = this.activeQuality !== 'low' && t < this.fx.strobeUntil;
    this.strobe.intensity = strobing && Math.floor(t * 20) % 2 === 0 ? 3.2 : 0;

    this.screen.update(performance.now(), t);
    this.trackActivity(t);
    this.frameMs = this.frameMs * 0.9 + (performance.now() - start) * 0.1;
  }

  private updateLocal(dt: number): void {
    if (this.dancing || this.poolFocused) return;
    const local = this.avatars.local;
    if (!local) return;
    const p = local.position;

    if (this.hop) {
      const h = this.hop;
      h.t = Math.min(1, h.t + dt / 0.55);
      const k = h.t * h.t * (3 - 2 * h.t);
      p.x = h.fromX + (h.toX - h.fromX) * k;
      p.z = h.fromZ + (h.toZ - h.fromZ) * k;
      if (h.t >= 1) {
        this.hop = null;
        this.flushPosition();
        h.then?.();
      }
    }
    const ko = local.knockedOut;
    if (ko) this.moveTarget = null;

    let dx = 0;
    let dz = 0;
    if (this.cardSeat) {
      this.moveTarget = null;
      if (this.inputEnabled && this.keys.has('ArrowLeft')) this.yaw += dt * 2.2;
      if (this.inputEnabled && this.keys.has('ArrowRight')) this.yaw -= dt * 2.2;
      return;
    }
    if (this.inputEnabled && !this.hop && !ko) {
      // Camera-relative WASD: W walks where the camera looks; ←/→ turn the camera.
      if (!this.cineActive) {
        if (this.keys.has('ArrowLeft')) this.yaw += dt * 2.2;
        if (this.keys.has('ArrowRight')) this.yaw -= dt * 2.2;
      }
      const fwd = this.walkFwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const right = this.walkRight.set(-fwd.z, 0, fwd.x);
      let f = 0;
      let r = 0;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) f += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) f -= 1;
      if (this.keys.has('KeyD')) r += 1;
      if (this.keys.has('KeyA')) r -= 1;
      if (f || r) {
        this.moveTarget = null;
        const len = Math.hypot(f, r);
        dx = ((fwd.x * f + right.x * r) / len) * SPEED * dt;
        dz = ((fwd.z * f + right.z * r) / len) * SPEED * dt;
      }
    }
    if (this.moveTarget && !this.hop) {
      const tx = this.moveTarget.x - p.x;
      const tz = this.moveTarget.z - p.z;
      const dist = Math.hypot(tx, tz);
      if (dist < 0.05) this.moveTarget = null;
      else {
        const step = Math.min(dist, SPEED * dt);
        dx = (tx / dist) * step;
        dz = (tz / dist) * step;
      }
    }
    const walking = !!(dx || dz);
    // Knockback slides us (decays fast) on top of any input.
    if (this.knock.lengthSq() > 0.01) {
      dx += this.knock.x * dt;
      dz += this.knock.y * dt;
      this.knock.multiplyScalar(Math.exp(-dt * 7));
    } else this.knock.set(0, 0);
    if (dx || dz) {
      // Walking ends poses and dances. Jumps continue while moving.
      if (walking) {
        if (local.emote === 'sit') this.standUp();
        if (local.emote && local.emote !== 'jump') {
          local.setEmote(null);
          this.cb.onLocalEmote(null);
        }
      }
      let next: { x: number; z: number };
      if (onStage(p.x, p.z)) {
        // Up on the stage: stay on it (E to get down) and walk around the gear.
        const c = clampStage(p.x + dx, p.z + dz);
        next = { x: c.x, z: p.z };
        if (hit(this.lounge.stageColliders, next.x, next.z)) next.x = p.x;
        next.z = c.z;
        if (hit(this.lounge.stageColliders, next.x, next.z)) next.z = p.z;
      } else next = resolveMove(this.lounge.colliders, p.x, p.z, p.x + dx, p.z + dz);
      if (this.moveTarget && Math.abs(next.x - p.x) + Math.abs(next.z - p.z) < 1e-4) this.moveTarget = null; // stuck
      p.x = next.x;
      p.z = next.z;
    }

    // Walking away from the decks hands them back.
    if (this.isDj() && Math.hypot(p.x - DJ_SPOT.x, p.z - DJ_SPOT.z) > 1.2) this.leaveDj();

    const it = this.findInteraction();
    this.interaction = it;
    const label = it?.label ?? null;
    const canPunch = !ko && !this.hop && local.emote !== 'sit' && !this.isDj() && this.someoneInReach();
    const canJump = !ko && !this.hop && local.emote !== 'sit';
    if (label !== this.promptLabel || canPunch !== this.promptPunch || canJump !== this.promptJump) {
      this.promptLabel = label;
      this.promptPunch = canPunch;
      this.promptJump = canJump;
      this.cb.onPrompt(label, canPunch, canJump);
    }

    const now = performance.now();
    if (now - this.lastSent.at >= 1000 / LIMITS.positionHz && (p.x !== this.lastSent.x || p.z !== this.lastSent.z)) {
      this.lastSent = { x: p.x, z: p.z, at: now };
      this.cb.onLocalMove(p.x, p.z);
    }
  }

  private someoneInReach(): boolean {
    const p = this.avatars.local!.position;
    const stage = onStage(p.x, p.z);
    const heading = this.avatars.local!.heading;
    for (const [id, a] of this.avatars.others()) {
      const q = a.position;
      if (id === this.djId || a.knockedOut || a.emote === 'sit') continue;
      if (onStage(q.x, q.z) !== stage) continue;
      const dx = q.x - p.x;
      const dz = q.z - p.z;
      const distance = Math.hypot(dx, dz);
      if (distance < 1e-3 || distance > FIGHT.range) continue;
      if (dx * Math.sin(heading) + dz * Math.cos(heading) >= FIGHT.cone * distance) return true;
    }
    return false;
  }

  /** Frame-rate cap from the settings and the current view, before the idle / unfocused throttles. */
  private baseFps(): number {
    if (this.pokerExpanded) return Math.min(20, this.frameRate);
    if (!this.inputEnabled) return FPS_BACKDROP;
    if (this.poolFocused) return Math.max(60, this.frameRate);
    return this.cine >= 1 ? FPS_CINEMA : this.frameRate;
  }

  /**
   * The cap the loop renders at. A laptop GPU that keeps up never trips AdaptiveResolution, so without
   * these throttles a still room would be redrawn at full rate for hours while people just listen.
   * Focus inside the YouTube iframe still counts as focused (document.hasFocus covers child frames).
   */
  private maxFps(): number {
    const base = this.baseFps();
    if (!document.hasFocus()) return Math.min(base, FPS_UNFOCUSED);
    if (this.dancing) return base;
    return this.idle ? Math.min(base, FPS_IDLE) : base;
  }

  /** Nothing has moved for IDLE_AFTER_MS (see trackActivity). */
  private get idle(): boolean {
    return this.inputEnabled && performance.now() - this.lastActiveAt > IDLE_AFTER_MS;
  }

  /** Mark the room active when anything visibly moves; maxFps drops to FPS_IDLE after a quiet spell. */
  private trackActivity(t: number): void {
    const local = this.avatars.local?.position;
    const cam = this.camera;
    const moving =
      this.keys.size > 0 || this.drag !== null || this.touches.size > 0 || this.moveTarget !== null || this.hop !== null ||
      this.poolFocused || (this.cine > 0 && this.cine < 1) ||
      this.fx.busy(t) || (this.activeQuality !== 'low' && this.bursts.busy) || this.pool.busy || this.avatars.remotesMoving ||
      cam.position.distanceToSquared(this.lastCamPos) > 1e-6 || 1 - Math.abs(cam.quaternion.dot(this.lastCamQuat)) > 1e-7 ||
      (local !== undefined && local.distanceToSquared(this.lastLocalPos) > 1e-6);
    this.lastCamPos.copy(cam.position);
    this.lastCamQuat.copy(cam.quaternion);
    if (local) this.lastLocalPos.copy(local);
    if (moving) this.lastActiveAt = performance.now();
  }

  /** Wake from the idle frame rate at once (input arrives between frames). */
  private readonly wake = (): void => {
    this.lastActiveAt = performance.now();
  };

  setPoolFocused(focused: boolean): void {
    if (this.poolFocused === focused) return;
    this.poolFocused = focused;
    this.poolPress = null;
    this.lastFrameAt = 0;
    this.clearKeys();
    this.moveTarget = null;
    this.drag = null;
    this.touches.clear();
    this.pinchDist = 0;
    this.avatars.group.visible = !focused;
    (focused ? this.poolScene : this.scene).add(this.pool.root);
    this.applyQuality();
    this.onResize();
    if (!focused) this.updateCamera(0);
  }

  private updatePoolCamera(): void {
    const portrait = this.camera.aspect < 1;
    const width = this.host.clientWidth || window.innerWidth;
    const height = this.host.clientHeight || window.innerHeight;
    const compact = !portrait && height <= 460;
    const long = (POOL.halfX + POOL.rail) * 2;
    const short = (POOL.halfZ + POOL.rail) * 2;
    const availableWidth = width - (portrait ? 24 : compact ? 384 : 304);
    const availableHeight = compact ? height - 32 : Math.max(height * 0.35, height - (portrait ? 354 : 270));
    const unitsPerPixel = POOL.scale * Math.max(
      (portrait ? short : long) / Math.max(width * 0.3, availableWidth),
      (portrait ? long : short) / availableHeight,
    );
    const distance = height * unitsPerPixel / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    // Leave extra room below the felt for the controls.
    const centerX = POOL.x - (portrait ? 62 : 0) * unitsPerPixel;
    const centerZ = POOL.z + (portrait || compact ? 0 : 36) * unitsPerPixel;
    this.camera.position.set(centerX, POOL.height + distance, centerZ);
    this.camera.up.set(portrait ? 1 : 0, 0, portrait ? 0 : -1);
    this.camera.lookAt(centerX, POOL.height, centerZ);
    this.camera.up.set(0, 1, 0);
    this.camera.updateMatrixWorld();
  }

  private updateViewFov(): void {
    this.camera.fov = this.poolFocused ? (this.camera.aspect < 1 ? 50 : 40) : this.baseFov;
    this.camera.updateProjectionMatrix();
  }

  private render(): void {
    const now = performance.now();
    if (this.lastFrameAt) {
      const interval = now - this.lastFrameAt;
      if (interval < 250) this.frameIntervalMs = this.frameIntervalMs * 0.95 + interval * 0.05;
      const sample = this.poolFocused ? Math.min(interval, 250) : interval;
      const limit = this.maxFps();
      // The budget is the cap, or the display's refresh interval when the cap is faster than the display.
      const budget = Math.max(1000 / limit, this.loop.refreshMs);
      // A window that mixes two caps (e.g. idle 30 fps, then 60) would read as slow frames: start a new one.
      if (limit !== this.lastFpsLimit) this.activeResolution.reset();
      else if (!document.hidden && this.activeResolution.sample(sample, budget, now)) this.onResize();
      this.lastFpsLimit = limit;
      if (!this.poolFocused && !this.struggleReported && this.resolution.struggling) {
        this.struggleReported = true;
        this.cb.onStruggling?.();
      }
    }
    this.lastFrameAt = now;
    const shadows = this.renderer.shadowMap;
    // While idle nothing that casts a shadow moves, so the last shadow map is still right: reuse it.
    const redrawShadows = !this.poolFocused && this.cine < 1 && !this.idle;
    shadows.autoUpdate = redrawShadows && this.quality === 'high';
    if (redrawShadows && this.quality === 'medium' && now >= this.nextShadowAt - 1) {
      shadows.needsUpdate = true;
      this.nextShadowAt = Math.max(now, this.nextShadowAt + MEDIUM_SHADOW_INTERVAL_MS);
    }
    if (this.poolFocused) this.renderPool();
    else this.renderer.render(this.scene, this.camera);
    this.video.render(this.camera);
    if (!this.poolFocused) {
      // The WebGL render just updated every world matrix: don't let the label pass walk the scene to redo it.
      this.scene.matrixWorldAutoUpdate = false;
      this.labelRenderer.render(this.scene, this.camera);
      this.scene.matrixWorldAutoUpdate = true;
    }
  }

  private renderPool(): void {
    // The camera is fixed in pool view. Capture the room once and redraw the table at full resolution.
    if (!this.poolBackdrop) {
      const { width, height } = this.renderer.domElement;
      this.poolBackdrop = new THREE.WebGLRenderTarget(width, height, {
        colorSpace: THREE.LinearSRGBColorSpace,
        type: this.renderer.extensions.has('EXT_color_buffer_float') ? THREE.HalfFloatType : THREE.UnsignedByteType,
      });
      this.renderer.setRenderTarget(this.poolBackdrop);
      this.renderer.render(this.scene, this.camera);
      this.renderer.setRenderTarget(null);
      this.poolScene.background = this.poolBackdrop.texture;
    }
    this.renderer.render(this.poolScene, this.camera);
  }

  private readonly clearPoolBackdrop = () => {
    this.poolScene.background = null;
    this.poolBackdrop?.dispose();
    this.poolBackdrop = null;
  };

  private readonly onResize = () => {
    if (this.host.hidden) return;
    this.clearPoolBackdrop();
    const w = this.host.clientWidth || window.innerWidth;
    const h = this.host.clientHeight || window.innerHeight;
    const aspect = w / h;
    this.camera.aspect = aspect;
    // Keep ~54° horizontally so the giant 16:9 screen fits across even on portrait phones.
    const hfov = THREE.MathUtils.degToRad(54);
    const vfov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(hfov / 2) / aspect));
    this.baseFov = Math.min(100, Math.max(58, vfov));
    this.updateViewFov();
    if (this.poolFocused) this.updatePoolCamera();
    this.renderer.setPixelRatio(this.activeResolution.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.video.resize(w, h);
    this.labelRenderer.setSize(w, h);
  };

  // Pointer: drag (mouse any button / one finger) orbits the camera; a click or tap without dragging walks there;
  // two fingers pinch to zoom.
  private aimPoolAt(e: PointerEvent, action: PoolPointAction): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.ndc.set((e.clientX - rect.left) / rect.width * 2 - 1, 1 - (e.clientY - rect.top) / rect.height * 2);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    if (!this.raycaster.ray.intersectPlane(this.poolPlane, this.poolPoint)) return;
    const x = (this.poolPoint.x - POOL.x) / POOL.scale;
    const z = (this.poolPoint.z - POOL.z) / POOL.scale;
    if (Math.abs(x) <= POOL.halfX + POOL.rail && Math.abs(z) <= POOL.halfZ + POOL.rail) {
      this.cb.onPoolPoint(x, z, action);
    }
  }

  private readonly onPointerDown = (e: PointerEvent) => {
    if (!this.inputEnabled) return;
    if (this.poolFocused) {
      if (e.isPrimary && e.button === 0) {
        this.renderer.domElement.setPointerCapture(e.pointerId);
        this.poolPress = { id: e.pointerId, x: e.clientX, y: e.clientY };
        this.aimPoolAt(e, 'preview');
      }
      return;
    }
    this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.touches.size === 2) {
      const [a, b] = [...this.touches.values()];
      this.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      this.drag = null;
      return;
    }
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: e.button === 2 };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  private readonly onPointerMove = (e: PointerEvent) => {
    if (this.poolFocused) {
      if (this.poolPress?.id === e.pointerId && e.buttons === 1) this.aimPoolAt(e, 'preview');
      return;
    }
    if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.touches.size === 2) {
      const [a, b] = [...this.touches.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinchDist > 0) this.setDistance(this.dist * (this.pinchDist / d));
      this.pinchDist = d;
      return;
    }
    const drag = this.drag;
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    drag.moved = true;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (this.cineActive) return; // the view is fixed on the screen
    this.yaw -= dx * CAM.dragSpeed;
    this.pitch = Math.min(CAM.pitchMax, Math.max(CAM.pitchMin, this.pitch + dy * CAM.dragSpeed));
  };

  private readonly onPointerUp = (e: PointerEvent) => {
    if (this.poolFocused) {
      const press = this.poolPress;
      if (press?.id !== e.pointerId) return;
      this.poolPress = null;
      if (e.type === 'pointerup') {
        const dragged = Math.hypot(e.clientX - press.x, e.clientY - press.y) >= (e.pointerType === 'touch' ? 6 : 2);
        this.aimPoolAt(e, dragged ? 'preview' : e.pointerType === 'touch' ? 'tap' : 'click');
      }
      return;
    }
    this.touches.delete(e.pointerId);
    if (this.touches.size < 2) this.pinchDist = 0;
    const drag = this.drag;
    if (!drag || drag.id !== e.pointerId) return;
    this.drag = null;
    // In cinema mode a click is just a click (on the screen): leave with E, Esc or the keys.
    if (!drag.moved && e.type === 'pointerup' && e.button === 0 && this.inputEnabled && !this.cineActive) {
      this.walkToScreenPoint(e.clientX, e.clientY);
    }
  };

  private setDistance(d: number): void {
    if (this.cineActive || this.poolFocused) return;
    this.dist = Math.min(CAM.distMax, Math.max(CAM.distMin, d));
  }

  private readonly onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.setDistance(this.dist * (e.deltaY > 0 ? 1.1 : 0.9));
  };

  private readonly onKeyDown = (e: KeyboardEvent) => {
    if (this.dancing || !this.inputEnabled || this.poolFocused || isTyping(e.target)) return;
    if (e.code === 'Space') {
      const target = e.target instanceof Element ? e.target : null;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey ||
          target?.closest('button, a[href], select, summary, [role="button"]')) return;
      e.preventDefault();
      if (!e.repeat) this.jump();
      return;
    }
    this.keys.add(e.code);
    if (e.code === 'KeyE' && !e.repeat) this.interact();
    if (e.code === 'KeyF' && !e.repeat) this.punch();
    if (e.code === 'KeyC' && !e.repeat) this.cheers();
    if (e.code === 'Escape' && !e.repeat && (this.cineActive || this.watchingSofa)) this.getUp();
  };

  private readonly onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private readonly onBlur = () => this.keys.clear();

  clearKeys(): void {
    this.keys.clear();
  }

  diagnostics() {
    const info = this.renderer.info;
    return {
      calls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      frameMs: Math.round(this.frameMs * 100) / 100,
      fps: Math.round(1000 / this.frameIntervalMs),
      fpsCap: this.baseFps(),
      fpsLimit: this.maxFps(),
      pixelRatio: this.activeResolution.pixelRatio,
      refreshHz: this.loop.refreshMs ? Math.round(1000 / this.loop.refreshMs) : 0,
      quality: this.quality,
      shadows: this.renderer.shadowMap.enabled,
      shadowSize: this.renderer.shadowMap.enabled ? this.key.shadow.mapSize.x : 0,
      avatars: this.avatars.count(),
      elapsed: this.elapsed,
    };
  }

  dispose(): void {
    this.pool.dispose();
    this.floor.dispose();
    this.cardModel.dispose();
    this.loop.stop();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keydown', this.wake);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onResize);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.clearPoolBackdrop);
    this.avatars.dispose();
    this.bartender.dispose();
    this.clearPoolBackdrop();
    this.environment?.dispose();
    this.renderer.dispose();
  }
}

function clampStage(x: number, z: number): { x: number; z: number } {
  const r = AVATAR_RADIUS + 0.15;
  return {
    x: Math.min(STAGE.maxX - r, Math.max(STAGE.minX + r, x)),
    // keep clear of the back wall / screen and of the very front lip
    z: Math.min(STAGE.maxZ - r, Math.max(STAGE.minZ + 2.2, z)),
  };
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return el instanceof HTMLElement &&
    (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable || !!el.closest('dialog[open]'));
}

const colorCache = new Map<string, THREE.Color | null>();
async function dominantColor(url: string | null): Promise<THREE.Color | null> {
  if (!url) return null;
  if (colorCache.has(url)) return colorCache.get(url)!;
  const img = new Image();
  img.src = `/api/img?u=${encodeURIComponent(url)}`;
  try {
    await img.decode();
  } catch {
    colorCache.set(url, null);
    return null;
  }
  const c = document.createElement('canvas');
  c.width = c.height = 24;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, 24, 24);
  const data = g.getImageData(0, 0, 24, 24).data;
  let r = 0;
  let gg = 0;
  let b = 0;
  let wsum = 0;
  const tmp = new THREE.Color();
  const hsl = { h: 0, s: 0, l: 0 };
  for (let i = 0; i < data.length; i += 4) {
    tmp.setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, THREE.SRGBColorSpace);
    tmp.getHSL(hsl);
    const w = hsl.s * hsl.s * (1 - Math.abs(hsl.l - 0.5) * 1.6) + 0.001;
    r += tmp.r * w;
    gg += tmp.g * w;
    b += tmp.b * w;
    wsum += w;
  }
  const color = new THREE.Color(r / wsum, gg / wsum, b / wsum);
  color.getHSL(hsl);
  color.setHSL(hsl.h, Math.max(0.65, hsl.s), 0.55);
  colorCache.set(url, color);
  return color;
}
