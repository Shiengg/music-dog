import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CARD_TABLE, cardSeats } from '../../shared/cardLayout';
import { CARD_GAMES, cardLabel, suit, type Card, type CardTableView } from '../../shared/cardTable';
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
  empty: new THREE.Color(0x60354f),
  occupied: new THREE.Color(0x873e5c),
  active: new THREE.Color(0x51cfc0),
  dealer: new THREE.Color(0xe4ac49),
};

export class CardTableModel {
  readonly root = new THREE.Group();
  readonly chairColliders: Box[] = [];
  private readonly props = new THREE.Group();
  private readonly cards = new THREE.Group();
  private readonly tokens = new THREE.Group();
  private readonly walnut = new THREE.MeshStandardMaterial({ color: 0x372029, roughness: 0.52 });
  private readonly brass = new THREE.MeshStandardMaterial({ color: 0xd4a15a, metalness: 0.65, roughness: 0.42 });
  private readonly upholstery = new THREE.MeshStandardMaterial({ roughness: 0.8 });
  private readonly active = new THREE.MeshStandardMaterial({ color: 0x51cfc0, emissive: 0x185a52, roughness: 0.58 });
  private readonly dealer = new THREE.MeshStandardMaterial({ color: 0xe4ac49, emissive: 0x42241a, roughness: 0.6 });
  private readonly chairPad = new RoundedBoxGeometry(chairHalf * 2, 0.13, chairHalf * 2, 2, 0.05);
  private readonly chairBack = new RoundedBoxGeometry(chairHalf * 2, 0.39, 0.11, 2, 0.04);
  private readonly chairLeg = new THREE.CylinderGeometry(0.047, 0.06, 0.68, 10);
  private readonly pads = new THREE.InstancedMesh(this.chairPad, this.upholstery, MAX_CHAIRS);
  private readonly backs = new THREE.InstancedMesh(this.chairBack, this.walnut, MAX_CHAIRS);
  private readonly legs = new THREE.InstancedMesh(this.chairLeg, this.brass, MAX_CHAIRS * 4);
  private readonly cardGeometry = new THREE.PlaneGeometry(0.27, 0.38).rotateX(-Math.PI / 2);
  private readonly faces = new Map<Card | null, THREE.MeshBasicMaterial>();
  private readonly markerGeometry = new THREE.CircleGeometry(0.12, 24).rotateX(-Math.PI / 2);
  private readonly motion: { mesh: THREE.Mesh; x: number; z: number; at: number }[] = [];
  private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private layoutKey = '';
  private cardKey = '';
  private hadRound = false;
  private previousCenter: Card[] = [];
  private markersKey = '';

  constructor() {
    this.root.name = 'card-table';
    this.root.add(this.props, this.pads, this.backs, this.legs, this.cards, this.tokens);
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
    ellipse(0.91, 0.023, height - 0.003, new THREE.MeshStandardMaterial({
      color: 0x265f57, roughness: 0.91, roughnessMap: fabricTexture(),
    }));
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.45, 0.86), new THREE.MeshBasicMaterial({
      map: neonSignTexture('bàn bài', '#f0b477'), transparent: true, depthWrite: false, toneMapped: false,
    }));
    sign.rotation.y = Math.PI / 2;
    sign.position.set(x - 2.98, 3.05, z);
    this.props.add(sign);
    this.sync(null);
  }

  private face(card: Card | null): THREE.MeshBasicMaterial {
    const existing = this.faces.get(card);
    if (existing) return existing;
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 134;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = card === null ? '#633652' : '#fff1dc';
    ctx.fillRect(0, 0, 96, 134);
    ctx.strokeStyle = card === null ? '#edc082' : '#b99364';
    ctx.lineWidth = 4;
    ctx.strokeRect(5, 5, 86, 124);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 38px system-ui';
    ctx.fillStyle = card === null ? '#edc082' : suit(card) >= 2 ? '#a1293d' : '#211928';
    ctx.fillText(card === null ? '✦' : cardLabel(card), 48, 68);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshBasicMaterial({ map: texture, polygonOffset: true, polygonOffsetFactor: -1 });
    this.faces.set(card, material);
    return material;
  }

  sync(view: CardTableView | null): void {
    const mode = view?.mode ?? 'poker';
    const count = view?.capacity ?? CARD_GAMES.poker.min;
    const seats = cardSeats(mode, count);
    const layoutKey = mode + count;
    if (layoutKey !== this.layoutKey) {
      this.layoutKey = layoutKey;
      this.markersKey = '';
      this.pads.count = this.backs.count = count;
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
        mount(this.backs, i, 0, seat.y + 0.14, -0.235);
        let leg = i * 4;
        for (const dx of [-0.21, 0.21]) for (const dz of [-0.21, 0.21]) {
          mount(this.legs, leg++, dx, 0.34, dz);
        }
        const r = seat.chairRadius;
        this.chairColliders.push({ minX: seat.x - r, maxX: seat.x + r, minZ: seat.z - r, maxZ: seat.z + r });
      }
      for (const mesh of [this.pads, this.backs, this.legs]) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
      }
    }
    const key = JSON.stringify([view?.round?.turn, view?.round?.dealer, view?.seats.map((seat) => seat.occupied)]);
    if (key !== this.markersKey) {
      this.markersKey = key;
      this.tokens.clear();
      seats.forEach((seat, i) => {
        const isDealer = (view?.round?.dealer ?? (mode === 'xiDach' ? 0 : -1)) === i;
        const isTurn = view?.round?.turn === i;
        this.pads.setColorAt(i, isTurn ? CHAIR_COLORS.active : isDealer ? CHAIR_COLORS.dealer :
          view?.seats[i].occupied ? CHAIR_COLORS.occupied : CHAIR_COLORS.empty);
        if (isTurn || isDealer) {
          const token = new THREE.Mesh(this.markerGeometry, isTurn ? this.active : this.dealer);
          token.position.set(x + (seat.x - x) * 0.78, height + 0.017, z + (seat.z - z) * 0.71);
          this.tokens.add(token);
        }
      });
      this.pads.instanceColor!.needsUpdate = true;
    }
    const center = view?.round?.center ?? [];
    const rows = view?.seats.map(({ count, revealed, folded }) => folded ? [] : revealed ?? Array<Card | null>(Math.min(count, 3)).fill(null)) ?? [];
    const cardKey = JSON.stringify([layoutKey, center, rows]);
    if (cardKey === this.cardKey) return;
    this.cardKey = cardKey;
    const initial = !this.hadRound;
    this.hadRound = Boolean(view?.round);
    this.cards.clear();
    this.motion.length = 0;
    const now = performance.now();
    const place = (card: Card | null, px: number, pz: number, turn: number, animate: boolean, delay: number) => {
      const mesh = new THREE.Mesh(this.cardGeometry, this.face(card));
      mesh.rotation.y = turn;
      mesh.position.set(px, height + 0.023 + delay * 0.00002, pz);
      this.cards.add(mesh);
      if (animate && !this.reduced) {
        mesh.position.x = x;
        mesh.position.z = z + 1.45;
        this.motion.push({ mesh, x: px, z: pz, at: now + delay });
      }
    };
    const spacing = center.length > 5 ? 0.22 : 0.4;
    center.forEach((card, i) => place(card, x, z + (i - (center.length - 1) / 2) * spacing,
      Math.PI / 2, card !== this.previousCenter[i], i * 38));
    this.previousCenter = center;
    rows.forEach((row, i) => {
      const seat = seats[i];
      row.forEach((card, j) => {
        const offset = (j - (row.length - 1) / 2) * 0.077;
        place(card, seat.cardX + Math.cos(seat.facing) * offset, seat.cardZ - Math.sin(seat.facing) * offset,
          seat.facing + Math.PI + offset * 0.7, initial, (i + j) * 36);
      });
    });
  }

  update(now: number): void {
    for (let i = this.motion.length - 1; i >= 0; i--) {
      const { mesh, at, x: targetX, z: targetZ } = this.motion[i];
      const t = Math.min(1, Math.max(0, (now - at) / 240));
      const ease = 1 - (1 - t) ** 3;
      mesh.position.x = THREE.MathUtils.lerp(x, targetX, ease);
      mesh.position.z = THREE.MathUtils.lerp(z + 1.45, targetZ, ease);
      mesh.position.y = height + 0.023 + Math.sin(t * Math.PI) * 0.2;
      if (t === 1) this.motion.splice(i, 1);
    }
  }

  dispose(): void {
    const geometries = new Set<THREE.BufferGeometry>([this.chairPad, this.chairBack, this.chairLeg, this.cardGeometry, this.markerGeometry]);
    const materials = new Set<THREE.Material>([this.walnut, this.brass, this.upholstery, this.active, this.dealer, ...this.faces.values()]);
    this.props.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        geometries.add(object.geometry);
        materials.add(object.material);
      }
    });
    for (const mesh of [this.pads, this.backs, this.legs]) mesh.dispose();
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) {
      if (material instanceof THREE.MeshBasicMaterial) material.map?.dispose();
      if (material instanceof THREE.MeshStandardMaterial) material.roughnessMap?.dispose();
      material.dispose();
    }
  }
}
