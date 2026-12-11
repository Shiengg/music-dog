import * as THREE from 'three';
import { POOL, POOL_GRAVITY, poolShotVelocity, type PoolBall, type PoolContact } from '../../shared/pool';
import { tracePoolAim, type TablePoint } from './poolAim';

export type PoolPreview = { kind: 'aim'; angle: number; power: number; contact: PoolContact; elevation: number }
  | { kind: 'place'; x: number; z: number } | null;

const radius = POOL.radius * POOL.scale;
const surface = POOL.height + 0.022;
const ARC_POINTS = 18;
const segment = (color: string) => new THREE.Mesh(
  new THREE.BoxGeometry(1, 0.008, 0.029),
  new THREE.MeshBasicMaterial({ color }),
);

function drawSegment(mesh: THREE.Mesh, from: TablePoint, to: TablePoint): void {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  mesh.position.set((from.x + to.x) * POOL.scale / 2, surface, (from.z + to.z) * POOL.scale / 2);
  mesh.rotation.y = -Math.atan2(dz, dx);
  mesh.scale.x = Math.hypot(dx, dz) * POOL.scale;
}

const pointAlong = (point: TablePoint, angle: number, distance: number): TablePoint => ({
  x: point.x + Math.cos(angle) * distance,
  z: point.z + Math.sin(angle) * distance,
});

export class PoolGuide {
  readonly root = new THREE.Group();
  private readonly cueLine = segment('#fff3d5');
  private readonly arrow = [segment('#ffcd77'), segment('#ffcd77'), segment('#ffcd77')];
  private readonly contact = new THREE.Mesh(
    new THREE.RingGeometry(radius * 0.83, radius, 32),
    new THREE.MeshBasicMaterial({ color: '#fff3d5' }),
  );
  private readonly placement = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 12, 8),
    new THREE.MeshBasicMaterial({ color: '#fff3d5', transparent: true, opacity: 0.6, depthWrite: false }),
  );
  private readonly stick = new THREE.Group();
  private readonly tip = new THREE.Mesh(
    new THREE.SphereGeometry(radius * 0.21, 10, 7),
    new THREE.MeshBasicMaterial({ color: '#ee775d', toneMapped: false }),
  );
  private readonly arcPoints = new THREE.BufferAttribute(new Float32Array(ARC_POINTS * 3), 3);
  private readonly arc = new THREE.Line(
    new THREE.BufferGeometry().setAttribute('position', this.arcPoints),
    new THREE.LineBasicMaterial({ color: '#a8e4ff', toneMapped: false }),
  );
  private cue: TablePoint | null = null;
  private angle = 0;
  private elevation = 0;
  private cueContact: PoolContact = { x: 0, y: 0 };
  private hitDistance = Infinity;
  private railDistance = Infinity;

  constructor() {
    this.contact.rotation.x = -Math.PI / 2;
    this.arc.frustumCulled = false;
    this.root.add(this.cueLine, ...this.arrow, this.contact, this.placement, this.stick, this.tip, this.arc);
    for (const [length, x, top, bottom, color] of [
      [0.94, -0.49, 0.019, 0.029, '#dfbe91'],
      [0.71, -1.315, 0.029, 0.036, '#603b2a'],
      [0.12, -1.72, 0.037, 0.038, '#231a1a'],
      [0.055, -0.025, 0.018, 0.019, '#ecdfbc'],
      [0.014, 0.008, 0.017, 0.017, '#487976'],
    ] as const) {
      const piece = new THREE.Mesh(
        new THREE.CylinderGeometry(top, bottom, length, 10),
        new THREE.MeshStandardMaterial({ color, roughness: 0.65 }),
      );
      piece.position.x = x;
      piece.rotation.z = -Math.PI / 2;
      this.stick.add(piece);
    }
    this.root.visible = false;
  }

  setPreview(preview: PoolPreview, balls: PoolBall[]): void {
    this.root.visible = preview !== null;
    this.cue = null;
    if (!preview) return;
    const aiming = preview.kind === 'aim';
    this.placement.visible = !aiming;
    this.stick.visible = this.cueLine.visible = this.tip.visible = aiming;
    this.arc.visible = false;
    this.contact.visible = false;
    for (const part of this.arrow) part.visible = false;
    if (preview.kind === 'place') {
      this.placement.position.set(preview.x * POOL.scale, POOL.height + radius, preview.z * POOL.scale);
      return;
    }
    const cue = balls[0];
    const { angle, contact, elevation, power } = preview;
    const { point, hit, distance } = tracePoolAim(cue, angle, balls, cue.id);
    drawSegment(this.cueLine, pointAlong(cue, angle, Math.min(distance, POOL.radius)), point);
    this.cue = cue;
    this.angle = angle;
    this.elevation = elevation;
    this.cueContact = contact;
    this.hitDistance = hit ? distance : Infinity;
    this.railDistance = tracePoolAim(cue, angle, [], cue.id).distance;
    this.stick.rotation.set(0, -angle, -Math.max(0.045, elevation * Math.PI / 180), 'YXZ');
    this.setPower(power);
    if (!hit) return;

    this.contact.position.set(point.x * POOL.scale, surface + 0.005, point.z * POOL.scale);
    const aim = Math.atan2(hit.z - point.z, hit.x - point.x);
    const { distance: travel } = tracePoolAim(hit, aim, balls.filter(({ id }) => id !== cue.id), hit.id);
    const length = Math.min(0.42, travel);
    const blocked = length <= POOL.radius + 0.028;
    const tip = pointAlong(hit, aim, blocked ? POOL.radius * 0.75 : length);
    const arm = blocked ? POOL.radius * 0.7 : Math.min(0.055, (length - POOL.radius) * 0.7);
    drawSegment(this.arrow[0], pointAlong(hit, aim, blocked ? -POOL.radius * 0.55 : POOL.radius), tip);
    drawSegment(this.arrow[1], pointAlong(tip, aim + 2.56, arm), tip);
    drawSegment(this.arrow[2], pointAlong(tip, aim - 2.56, arm), tip);
    for (const part of this.arrow) {
      if (blocked) part.position.y = POOL.height + radius * 2 + 0.012;
    }
  }

  setPower(power: number): void {
    if (!this.cue) return;
    const { cue, angle, elevation, cueContact } = this;
    const depth = Math.sqrt(1 - cueContact.x ** 2 - cueContact.y ** 2);
    const impact = pointAlong(pointAlong(cue, angle, -POOL.radius * depth), angle + Math.PI / 2, POOL.radius * cueContact.x);
    const hitY = POOL.height + radius * (1 + cueContact.y);
    this.tip.position.set(impact.x * POOL.scale, hitY, impact.z * POOL.scale);
    const pullback = (0.036 + power * 0.26);
    const pitch = Math.max(0.045, elevation * Math.PI / 180);
    this.stick.position.set(
      this.tip.position.x - Math.cos(angle) * Math.cos(pitch) * pullback,
      hitY + Math.sin(pitch) * pullback,
      this.tip.position.z - Math.sin(angle) * Math.cos(pitch) * pullback,
    );

    const { travel, rise } = poolShotVelocity(cueContact, elevation, power);
    const timeAtHit = this.hitDistance / travel;
    const clearsFirst = rise * timeAtHit - POOL_GRAVITY * timeAtHit ** 2 / 2 > 2 * POOL.radius;
    this.contact.visible = Number.isFinite(this.hitDistance) && !clearsFirst;
    for (const part of this.arrow) part.visible = this.contact.visible;

    this.arc.visible = rise > 0.22;
    if (!this.arc.visible) return;
    const flight = Math.min(2 * rise / POOL_GRAVITY, this.railDistance / travel, clearsFirst ? Infinity : timeAtHit);
    for (let i = 0; i < ARC_POINTS; i++) {
      const t = flight * i / (ARC_POINTS - 1);
      const base = pointAlong(cue, angle, travel * t);
      const height = Math.max(0, rise * t - POOL_GRAVITY * t ** 2 / 2);
      this.arcPoints.setXYZ(i, base.x * POOL.scale, POOL.height + radius + height * POOL.scale, base.z * POOL.scale);
    }
    this.arcPoints.needsUpdate = true;
  }

  dispose(): void {
    this.root.traverse((object) => {
      if (!(object instanceof THREE.Mesh) && !(object instanceof THREE.Line)) return;
      object.geometry.dispose();
      object.material.dispose();
    });
  }
}
