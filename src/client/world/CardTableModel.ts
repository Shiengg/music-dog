import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CARD_TABLE, cardSeats } from '../../shared/cardLayout';
import { CARD_GAMES, rank, suit, type Card, type CardTableView } from '../../shared/cardTable';
import { fabricTexture, neonSignTexture } from './textures';
import type { Box } from './colliders';

const { x, z, halfWidth, halfLength, height, chairHalf } = CARD_TABLE;
export const CARD_TABLE_COLLIDERS: Box[] = Array.from({ length: 31 }, (_, i) => {
  const low = halfLength * (i / 15.5 - 1);
  const high = low + halfLength / 15.5;
  const closest = Math.max(low, -high, 0);
  const width = halfWidth * Math.sqrt(1 - (closest / halfLength) ** 2);
  return { minX: x - width, maxX: x + width, minZ: z + low, maxZ: z + high };
});

const MAX_CHAIRS = Math.max(...Object.values(CARD_GAMES).map(({ max }) => max));
const CHAIR_COLORS = {
  empty: new THREE.Color(0x234651),
  occupied: new THREE.Color(0x167675),
  active: new THREE.Color(0xe9b866),
  own: new THREE.Color(0x52f5cf),
};
const CHIP_COLORS = [0xc8423f, 0xf3e4c4, 0x24182a].map((hex) => new THREE.Color(hex));
const MAX_CHIPS = 160;
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUITS = '♠♣♦♥';
const CARD_FONT = '"Be Vietnam Pro", system-ui, sans-serif';

/** A closed ellipse around the table centre at the given fraction of the tabletop radii. */
class RailCurve extends THREE.Curve<THREE.Vector3> {
  constructor(private readonly scale: number, private readonly y: number) { super(); }
  override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const a = t * Math.PI * 2;
    return target.set(x + Math.cos(a) * halfWidth * this.scale, this.y, z + Math.sin(a) * halfLength * this.scale);
  }
}

function rounded(ctx: CanvasRenderingContext2D, x0: number, y0: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x0, y0, w, h, r);
}

/** Baize top: a lit centre, a soft edge, and the brass betting line the HUD felt also carries. */
function feltTexture(poker: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 1);
  const glow = ctx.createRadialGradient(256, 236, 20, 256, 256, 256);
  glow.addColorStop(0, '#26a794');
  glow.addColorStop(0.55, '#0b726b');
  glow.addColorStop(1, '#063336');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 5200; i++) {
    ctx.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.05)';
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 1.5, 1.5);
  }
  ctx.strokeStyle = 'rgba(240, 214, 160, 0.42)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(256, 256, 186, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(252, 215, 144, .74)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(256, 256, 244, 0, Math.PI * 2);
  ctx.stroke();
  // Cylinder cap U runs along the long axis. Draw in world units so the slots match the cards.
  if (poker) {
    ctx.translate(256, 256);
    ctx.scale(256 / (halfLength * .91), 256 / (halfWidth * .91));
    ctx.lineWidth = .009;
    ctx.strokeStyle = 'rgba(255, 232, 175, .6)';
    ctx.fillStyle = 'rgba(0, 24, 36, .18)';
    for (let i = -2; i <= 2; i++) {
      rounded(ctx, i * .4 - .145, -.2, .29, .4, .03);
      ctx.fill();
      ctx.stroke();
    }
    ctx.fillStyle = '#d9c58b';
    ctx.textAlign = 'center';
    ctx.rotate(Math.PI);
    ctx.scale(.01, .01);
    ctx.font = 'bold 13px Georgia, serif';
    ctx.fillText('♠   L O U N G E   ♠', 0, -32);
    ctx.font = 'bold 10px system-ui';
    ctx.fillText('T E X A S   H O L D ’ E M', 0, 40);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Puck face with a centred word, matching the HUD's brass dealer puck. */
function puckTexture(word: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const fill = ctx.createLinearGradient(0, 0, 0, 128);
  fill.addColorStop(0, '#f8e2b2');
  fill.addColorStop(1, '#c8924f');
  ctx.fillStyle = fill;
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#2a1a10';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `800 ${word.length > 1 ? 46 : 70}px ${CARD_FONT}`;
  ctx.fillText(word, 64, 68);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class CardTableModel {
  readonly root = new THREE.Group();
  readonly chairColliders: Box[] = [];
  private readonly pokerFelt = feltTexture(true);
  private plainFelt?: THREE.CanvasTexture;
  private readonly cloth = new THREE.MeshStandardMaterial({
    map: this.pokerFelt, roughness: .94, roughnessMap: fabricTexture(), emissive: 0x042321,
  });
  private readonly props = new THREE.Group();
  private readonly cards = new THREE.Group();
  private readonly tokens = new THREE.Group();
  private readonly walnut = new THREE.MeshStandardMaterial({ color: 0x241927, roughness: 0.52 });
  private readonly brass = new THREE.MeshStandardMaterial({ color: 0xf0bb65, emissive: 0x613712, metalness: 0.48, roughness: 0.42 });
  private readonly upholstery = new THREE.MeshStandardMaterial({ roughness: 0.8 });
  private readonly active = new THREE.MeshBasicMaterial({ color: 0xffd89a, transparent: true, opacity: 0.9, toneMapped: false });
  private readonly activeOwn = new THREE.MeshBasicMaterial({ color: 0x52f5cf, transparent: true, opacity: 0.9, toneMapped: false });
  private readonly leather = new THREE.MeshStandardMaterial({ color: 0x172330, roughness: 0.46 });
  private readonly chipMaterial = new THREE.MeshStandardMaterial({ roughness: 0.48 });
  private readonly chipGeometry = new THREE.CylinderGeometry(0.056, 0.056, 0.015, 20);
  private readonly chips = new THREE.InstancedMesh(this.chipGeometry, this.chipMaterial, MAX_CHIPS);
  private readonly puckGeometry = new THREE.CylinderGeometry(0.085, 0.085, 0.026, 28);
  private readonly puckSide = new THREE.MeshStandardMaterial({ color: 0xc8924f, metalness: 0.5, roughness: 0.4 });
  private readonly puckFaces = new Map<string, THREE.MeshStandardMaterial>();
  private readonly canvases = new Map<Card | null, HTMLCanvasElement>();
  private readonly chairPad = new RoundedBoxGeometry(chairHalf * 2, 0.13, chairHalf * 2, 2, 0.05);
  private readonly chairBack = new RoundedBoxGeometry(chairHalf * 2, 0.51, 0.14, 3, 0.065);
  private readonly chairLeg = new THREE.CylinderGeometry(0.047, 0.06, 0.68, 10);
  private readonly trim = new THREE.InstancedMesh(
    new RoundedBoxGeometry(chairHalf * 2 + .006, .022, .148, 1, .009), this.brass, MAX_CHAIRS,
  );
  private readonly pads = new THREE.InstancedMesh(this.chairPad, this.upholstery, MAX_CHAIRS);
  private readonly backs = new THREE.InstancedMesh(this.chairBack, this.upholstery, MAX_CHAIRS);
  private readonly legs = new THREE.InstancedMesh(this.chairLeg, this.brass, MAX_CHAIRS * 4);
  private readonly cardGeometry = new THREE.PlaneGeometry(0.27, 0.38).rotateX(-Math.PI / 2);
  private readonly faces = new Map<Card | null, THREE.MeshBasicMaterial>();
  // Every concealed hand shares one draw call, even at a full table.
  private readonly concealed = new THREE.InstancedMesh(this.cardGeometry, this.face(null), MAX_CHAIRS * 3);
  private readonly cardMatrix = new THREE.Matrix4();
  private readonly markerGeometry = new THREE.RingGeometry(0.27, 0.31, 48).rotateX(-Math.PI / 2);
  private readonly motion: { target: THREE.Mesh | number; turn: number; x: number; y: number; z: number; at: number }[] = [];
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private layoutKey = '';
  private cardKey = '';
  private hadRound = false;
  private previousCenter: Card[] = [];
  private markersKey = '';
  private chipKey = '';

  constructor() {
    this.root.name = 'card-table';
    this.root.add(this.props, this.trim, this.pads, this.backs, this.legs, this.cards, this.tokens, this.chips, this.concealed);
    this.concealed.count = 0;
    this.concealed.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.concealed.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, height, z), halfLength + .4);
    this.chips.count = 0;
    this.chips.castShadow = true;
    const ellipse = (radius: number, depth: number, y: number, mat: THREE.Material) => {
      const top = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, depth, 64), mat);
      top.scale.set(halfWidth, 1, halfLength);
      top.position.set(x, y, z);
      top.castShadow = true;
      top.receiveShadow = true;
      this.props.add(top);
    };
    for (const dz of [-1.75, 1.75]) {
      const base = new THREE.Mesh(new RoundedBoxGeometry(1.06, 0.11, 0.86, 2, 0.04), this.walnut);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.3, 1.06, 16), this.walnut);
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.31, 0.055, 16), this.brass);
      base.position.set(x, 0.06, z + dz);
      stem.position.set(x, 0.59, z + dz);
      collar.position.set(x, 0.14, z + dz);
      this.props.add(base, stem, collar);
    }
    ellipse(1, 0.24, height - 0.12, this.walnut);
    ellipse(1.005, 0.027, height - 0.075, this.brass);
    const feltSide = new THREE.MeshStandardMaterial({ color: 0x0b4b49, roughness: 0.95 });
    const felt = new THREE.Mesh(new THREE.CylinderGeometry(0.91, 0.91, 0.023, 96), [feltSide, this.cloth, feltSide]);
    felt.scale.set(halfWidth, 1, halfLength);
    felt.position.set(x, height - 0.003, z);
    felt.receiveShadow = true;
    this.props.add(felt);
    // Padded rail and its brass inlay, as on the HUD felt.
    const rail = new THREE.Mesh(new THREE.TubeGeometry(new RailCurve(0.955, height + 0.012), 144, 0.068, 10, true), this.leather);
    const inlay = new THREE.Mesh(new THREE.TubeGeometry(new RailCurve(0.89, height + 0.018), 144, 0.012, 6, true), this.brass);
    rail.castShadow = true;
    rail.receiveShadow = true;
    this.props.add(rail, inlay);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.45, 0.86), new THREE.MeshBasicMaterial({
      map: neonSignTexture('bàn bài', '#f0b477'), transparent: true, depthWrite: false, toneMapped: false,
    }));
    sign.rotation.y = Math.PI / 2;
    sign.position.set(x - 2.98, 3.05, z);
    this.props.add(sign);
    this.sync(null);
    document.fonts?.load(`800 40px ${CARD_FONT}`).then(() => {
      for (const [card, canvas] of this.canvases) {
        this.paint(card, canvas);
        const map = this.faces.get(card)?.map;
        if (map) map.needsUpdate = true;
      }
    }).catch(() => {});
  }

  /** Card art shared with the HUD: cream face, corner index, large pip; plum back with a brass lattice. */
  private paint(card: Card | null, canvas: HTMLCanvasElement): void {
    const W = 128;
    const H = 180;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, W, H);
    rounded(ctx, 2, 2, W - 4, H - 4, 14);
    if (card === null) {
      ctx.fillStyle = '#7e233e';
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = 'rgba(226, 178, 110, 0.4)';
      ctx.lineWidth = 2;
      for (let d = -H; d < W + H; d += 22) {
        ctx.beginPath(); ctx.moveTo(d, 0); ctx.lineTo(d + H, H); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(d + H, 0); ctx.lineTo(d, H); ctx.stroke();
      }
      ctx.restore();
      rounded(ctx, 8, 8, W - 16, H - 16, 9);
      ctx.strokeStyle = '#f6ead2';
      ctx.lineWidth = 5;
      ctx.stroke();
      return;
    }
    const fill = ctx.createLinearGradient(0, 0, W, H);
    fill.addColorStop(0, '#fffaf1');
    fill.addColorStop(1, '#f1e2c4');
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = '#c9b086';
    ctx.lineWidth = 3;
    ctx.stroke();
    const glyph = SUITS[suit(card)];
    const rankText = RANKS[rank(card) - 2];
    ctx.fillStyle = suit(card) >= 2 ? '#b4233a' : '#1d1620';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const corner = () => {
      ctx.font = `800 ${rankText.length > 1 ? 34 : 40}px ${CARD_FONT}`;
      ctx.fillText(rankText, 26, 46);
      ctx.font = `700 30px ${CARD_FONT}`;
      ctx.fillText(glyph, 26, 76);
    };
    corner();
    ctx.save();
    ctx.translate(W, H);
    ctx.rotate(Math.PI);
    corner();
    ctx.restore();
    ctx.font = `86px ${CARD_FONT}`;
    ctx.textBaseline = 'middle';
    ctx.fillText(glyph, W / 2 + 6, H / 2 + 6);
  }

  private face(card: Card | null): THREE.MeshBasicMaterial {
    const existing = this.faces.get(card);
    if (existing) return existing;
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 180;
    this.paint(card, canvas);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    const material = new THREE.MeshBasicMaterial({ map: texture, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -1 });
    this.faces.set(card, material);
    this.canvases.set(card, canvas);
    return material;
  }

  private puck(word: string): THREE.MeshStandardMaterial {
    let material = this.puckFaces.get(word);
    if (!material) {
      material = new THREE.MeshStandardMaterial({ map: puckTexture(word), metalness: 0.25, roughness: 0.45 });
      this.puckFaces.set(word, material);
    }
    return material;
  }

  private positionCard(target: THREE.Mesh | number, turn: number, px: number, py: number, pz: number): void {
    if (typeof target === 'number') {
      this.concealed.setMatrixAt(target, this.cardMatrix.makeRotationY(turn).setPosition(px, py, pz));
    } else {
      target.rotation.y = turn;
      target.position.set(px, py, pz);
    }
  }

  sync(view: CardTableView | null): void {
    const mode = view?.mode ?? 'poker';
    const count = view?.capacity ?? CARD_GAMES.poker.min;
    const seats = cardSeats(mode, count);
    const layoutKey = mode + count;
    if (layoutKey !== this.layoutKey) {
      this.layoutKey = layoutKey;
      this.cloth.map = mode === 'poker' ? this.pokerFelt : (this.plainFelt ??= feltTexture(false));
      this.markersKey = '';
      this.trim.count = this.pads.count = this.backs.count = count;
      this.legs.count = count * 4;
      this.chairColliders.length = 0;
      const anchor = new THREE.Object3D();
      const matrix = new THREE.Matrix4();
      const world = new THREE.Matrix4();
      for (const [i, seat] of seats.entries()) {
        anchor.position.set(seat.x, 0, seat.z);
        anchor.rotation.y = seat.facing;
        anchor.updateMatrix();
        const mount = (mesh: THREE.InstancedMesh, index: number, dx: number, y: number, dz: number) =>
          mesh.setMatrixAt(index, world.multiplyMatrices(anchor.matrix, matrix.makeTranslation(dx, y, dz)));
        mount(this.pads, i, 0, seat.y - 0.065, 0);
        mount(this.trim, i, 0, seat.y + .34, -.235);
        mount(this.backs, i, 0, seat.y + 0.19, -0.235);
        let leg = i * 4;
        for (const dx of [-0.21, 0.21]) for (const dz of [-0.21, 0.21]) {
          mount(this.legs, leg++, dx, 0.34, dz);
        }
        const r = seat.chairRadius;
        this.chairColliders.push({ minX: seat.x - r, maxX: seat.x + r, minZ: seat.z - r, maxZ: seat.z + r });
      }
      for (const mesh of [this.trim, this.pads, this.backs, this.legs]) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
      }
    }
    const own = view?.ownSeat ?? null;
    const key = JSON.stringify([view?.round?.turn, view?.round?.dealer, own, view?.active, view?.seats.map((seat) => seat.occupied)]);
    if (key !== this.markersKey) {
      this.markersKey = key;
      this.tokens.clear();
      seats.forEach((seat, i) => {
        const isDealer = (view?.round?.dealer ?? (mode === 'xiDach' ? 0 : -1)) === i;
        const isTurn = Boolean(view?.active) && view?.round?.turn === i;
        this.backs.setColorAt(i, view?.seats[i].occupied ? CHAIR_COLORS.occupied : CHAIR_COLORS.empty);
        this.pads.setColorAt(i, isTurn ? (i === own ? CHAIR_COLORS.own : CHAIR_COLORS.active) :
          view?.seats[i].occupied ? CHAIR_COLORS.occupied : CHAIR_COLORS.empty);
        const sideX = Math.cos(seat.facing) * 0.2;
        const sideZ = -Math.sin(seat.facing) * 0.2;
        if (isTurn) {
          const ring = new THREE.Mesh(this.markerGeometry, i === own ? this.activeOwn : this.active);
          ring.position.set(seat.cardX, height + 0.014, seat.cardZ);
          this.tokens.add(ring);
        }
        if (isDealer) {
          const word = mode === 'xiDach' ? 'Cái' : 'D';
          const puck = new THREE.Mesh(this.puckGeometry, [this.puckSide, this.puck(word), this.puckSide]);
          puck.position.set(x + (seat.x - x) * 0.74 + sideX, height + 0.022, z + (seat.z - z) * 0.7 + sideZ);
          puck.rotation.y = seat.facing + Math.PI;
          puck.castShadow = true;
          this.tokens.add(puck);
        }
      });
      this.backs.instanceColor!.needsUpdate = true;
      this.pads.instanceColor!.needsUpdate = true;
    }
    this.syncChips(view, seats);
    const center = view?.round?.center ?? [];
    const rows = view?.seats.map(({ count, revealed, folded }) => folded ? [] : revealed ?? Array<Card | null>(Math.min(count, 3)).fill(null)) ?? [];
    const cardKey = JSON.stringify([layoutKey, center, rows]);
    if (cardKey === this.cardKey) return;
    this.cardKey = cardKey;
    const initial = !this.hadRound;
    this.hadRound = Boolean(view?.round);
    let used = 0;
    this.concealed.count = 0;
    this.motion.length = 0;
    const now = performance.now();
    const place = (card: Card | null, px: number, pz: number, turn: number, animate: boolean, delay: number) => {
      let target: THREE.Mesh | number;
      if (card === null) {
        target = this.concealed.count++;
      } else {
        const face = this.face(card);
        let mesh = this.cards.children[used++] as THREE.Mesh | undefined;
        if (!mesh) {
          mesh = new THREE.Mesh(this.cardGeometry, face);
          this.cards.add(mesh);
        } else mesh.material = face;
        mesh.visible = true;
        target = mesh;
      }
      const y = height + .023 + delay * .00002;
      if (animate && !this.reduced) {
        this.positionCard(target, turn, x, y, z + 1.45);
        this.motion.push({ target, turn, x: px, y, z: pz, at: now + delay });
      } else this.positionCard(target, turn, px, y, pz);
    };
    const spacing = center.length > 5 ? 0.22 : 0.4;
    center.forEach((card, i) => place(card, x, z + (i - (mode === 'poker' ? 2 : (center.length - 1) / 2)) * spacing,
      Math.PI / 2, card !== this.previousCenter[i], Math.max(0, i - this.previousCenter.length) * 38));
    this.previousCenter = center;
    rows.forEach((row, i) => {
      const seat = seats[i];
      row.forEach((card, j) => {
        const offset = (j - (row.length - 1) / 2) * 0.077;
        place(card, seat.cardX + Math.cos(seat.facing) * offset, seat.cardZ - Math.sin(seat.facing) * offset,
          seat.facing + Math.PI + offset * 0.7, initial, (i + j) * 36);
      });
    });
    if (this.concealed.count) this.concealed.instanceMatrix.needsUpdate = true;
    for (let i = used; i < this.cards.children.length; i++) this.cards.children[i].visible = false;
  }

  /** Chip stacks for live bets in front of each seat and the pot beside the board. */
  private syncChips(view: CardTableView | null, seats: ReturnType<typeof cardSeats>): void {
    const live = Boolean(view?.active);
    const bets = view?.seats.map((seat) => (live ? seat.committed ?? 0 : 0)) ?? [];
    const pot = live ? view?.round?.pot ?? 0 : 0;
    const key = JSON.stringify([this.layoutKey, bets, pot]);
    if (key === this.chipKey) return;
    this.chipKey = key;
    const matrix = new THREE.Matrix4();
    let used = 0;
    const stack = (amount: number, px: number, pz: number, seed: number) => {
      const height_ = Math.min(10, 2 + Math.floor(Math.log2(amount)));
      for (let k = 0; k < height_ && used < MAX_CHIPS; k++) {
        const jitter = ((seed * 7 + k * 13) % 5 - 2) * 0.0025;
        matrix.makeTranslation(px + jitter, height + 0.017 + k * 0.0155, pz - jitter);
        this.chips.setMatrixAt(used, matrix);
        this.chips.setColorAt(used, CHIP_COLORS[(k + seed) % CHIP_COLORS.length]);
        used++;
      }
    };
    bets.forEach((amount, i) => {
      const seat = seats[i];
      if (!amount || !seat) return;
      stack(amount, x + (seat.cardX - x) * 0.62 + Math.cos(seat.facing) * 0.16, z + (seat.cardZ - z) * 0.66 - Math.sin(seat.facing) * 0.16, i);
    });
    if (pot) {
      const parts = pot > 6 ? [Math.ceil(pot / 2), Math.floor(pot / 3), pot - Math.ceil(pot / 2) - Math.floor(pot / 3)] : [pot];
      parts.forEach((part, j) => { if (part > 0) stack(part, x + (j - (parts.length - 1) / 2) * 0.1, z + 1.28 + (j % 2) * 0.05, j + 3); });
    }
    this.chips.count = used;
    this.chips.instanceMatrix.needsUpdate = true;
    if (this.chips.instanceColor) this.chips.instanceColor.needsUpdate = true;
    this.chips.computeBoundingSphere();
  }

  update(now: number): void {
    let dirty = false;
    for (let i = this.motion.length - 1; i >= 0; i--) {
      const { target, turn, at, y, x: targetX, z: targetZ } = this.motion[i];
      const t = Math.min(1, Math.max(0, (now - at) / 240));
      const ease = 1 - (1 - t) ** 3;
      this.positionCard(target, turn, THREE.MathUtils.lerp(x, targetX, ease),
        y + Math.sin(t * Math.PI) * .16, THREE.MathUtils.lerp(z + 1.45, targetZ, ease));
      if (typeof target === 'number') dirty = true;
      if (t === 1) this.motion.splice(i, 1);
    }
    if (dirty) this.concealed.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.concealed.dispose();
    const geometries = new Set<THREE.BufferGeometry>([this.chairPad, this.chairBack, this.chairLeg, this.cardGeometry, this.markerGeometry, this.chipGeometry, this.puckGeometry]);
    const materials = new Set<THREE.Material>([this.walnut, this.brass, this.upholstery, this.active, this.activeOwn, this.leather,
      this.chipMaterial, this.puckSide, ...this.puckFaces.values(), ...this.faces.values()]);
    this.trim.geometry.dispose();
    this.cloth.map = null;
    this.pokerFelt.dispose();
    this.plainFelt?.dispose();
    this.chips.dispose();
    this.props.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        geometries.add(object.geometry);
        for (const material of [object.material].flat()) materials.add(material);
      }
    });
    for (const mesh of [this.trim, this.pads, this.backs, this.legs]) mesh.dispose();
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) {
      if (material instanceof THREE.MeshBasicMaterial) material.map?.dispose();
      if (material instanceof THREE.MeshStandardMaterial) {
        material.map?.dispose();
        material.roughnessMap?.dispose();
      }
      material.dispose();
    }
  }
}
