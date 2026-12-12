import type { PoolGroup, PoolPlayer } from '../../shared/pool';
import * as THREE from 'three';
import { FIGHT, LIMITS, onRing, onStage, RING, STAGE, type Cheers, type DrinkId, type EmoteState, type Hit, type Member } from '../../shared/protocol';
import { Avatar } from './Avatar';
import { PositionBuffer, ServerTimeMapper } from './PositionBuffer';

/** A place to sit: feet height (cushion top) and the direction a seated avatar faces.
 *  `cinema`: sitting here frames the stage screen (cinema mode, see LoungeGame). */
export type Seat = { x: number; z: number; y: number; facing: number; cinema?: boolean };

type Remote = {
  avatar: Avatar;
  /** Latest known position (seat checks); the drawn one lags behind through `path`. */
  target: THREE.Vector3;
  prev: THREE.Vector3;
  path: PositionBuffer;
};

/** Owns every avatar in the scene; remote ones replay their server positions at an even pace. */
export class AvatarManager {
  readonly group = new THREE.Group();
  local: Avatar | null = null;
  private readonly remotes = new Map<string, Remote>();
  private hostId: string | null = null;
  private selfId: string | null = null;
  private poolGroups = new Map<string, PoolGroup>();
  private readonly localPrev = new THREE.Vector3();
  private localVel = new THREE.Vector3();
  /** Server clock, so emotes started before we joined resume at the right moment. */
  serverNow: () => number = Date.now;
  seats: Seat[] = [];
  private readonly hp = new Map<string, number>();
  private djId: string | null = null;
  private readonly serverTime = new ServerTimeMapper();
  private readonly drawn = { x: 0, z: 0 };
  private readonly viewProjection = new THREE.Matrix4();
  private readonly view = new THREE.Frustum();
  // Room for tall accessories, jumps and shadows at the edge of the camera view.
  /** Some on-screen remote avatar moved during the last updateRemotes (keeps the game off its idle frame rate). */
  remotesMoving = false;
  private readonly avatarBounds = new THREE.Sphere(new THREE.Vector3(), 3.75);

  /** Our avatar or a remote one. */
  byId(memberId: string | null | undefined): Avatar | null {
    if (!memberId) return null;
    if (memberId === this.selfId) return this.local;
    return this.remotes.get(memberId)?.avatar ?? null;
  }

  setPoolGroups(players: PoolPlayer[]): void {
    const groups = new Map<string, PoolGroup>();
    for (const player of players) {
      if (!player.group) continue;
      groups.set(player.id, player.group);
      if (this.poolGroups.get(player.id) !== player.group) this.byId(player.id)?.setPoolGroup(player.group);
    }
    for (const id of this.poolGroups.keys()) {
      if (!groups.has(id)) this.byId(id)?.setPoolGroup(null);
    }
    this.poolGroups = groups;
  }

  /** Every avatar except ours, with its member id (for voice panning). */
  *others(): IterableIterator<[string, Avatar]> {
    for (const [id, r] of this.remotes) yield [id, r.avatar];
  }

  punch(memberId: string): void {
    if (memberId === this.selfId) return; // played locally already
    this.remotes.get(memberId)?.avatar.playPunch();
  }

  /** Someone else jumped: play it when their interpolated walk reaches that moment. */
  jump(memberId: string): void {
    if (memberId === this.selfId) return; // played locally already
    const r = this.remotes.get(memberId);
    r?.avatar.playJump(r.path.playbackDelay / 1000);
  }

  hit(h: Hit): void {
    this.hp.set(h.victimId, h.hp);
    this.byId(h.victimId)?.playHit(h.ko ? FIGHT.koMs / 1000 : 0);
  }

  setHp(memberId: string, hp: number): void {
    this.hp.set(memberId, hp);
    if (hp >= FIGHT.hpMax) this.byId(memberId)?.wakeUp();
  }

  setDrink(memberId: string, drink: DrinkId | null): void {
    this.byId(memberId)?.setDrink(drink);
  }

  react(memberId: string, emoji: string): void {
    this.byId(memberId)?.react(emoji);
  }

  /** "Dô!": everyone in the toast turns to the middle and raises their glass. */
  cheers(c: Cheers): void {
    for (const id of c.members) {
      const a = this.byId(id);
      if (!a) continue;
      a.faceTowards(c.x, c.z, 1.6);
      a.playCheers();
    }
  }

  setMic(memberId: string, on: boolean): void {
    this.byId(memberId)?.setBadges({ mic: on });
  }

  setDj(djId: string | null): void {
    const prev = this.djId;
    this.djId = djId;
    this.byId(prev)?.setBadges({ dj: false });
    this.byId(djId)?.setBadges({ dj: true });
  }

  cardSeats: Seat[] = [];

  nearestSeat(x: number, z: number, maxDist: number, available = false): Seat | null {
    let best: Seat | null = null;
    let bd = maxDist;
    for (const s of this.seats) {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < bd && (!available || !this.seatTaken(s))) {
        bd = d;
        best = s;
      }
    }
    return best;
  }

  /** Someone else is already sitting there (or heading there). */
  seatTaken(seat: Seat): boolean {
    for (const r of this.remotes.values()) {
      if (Math.hypot(r.target.x - seat.x, r.target.z - seat.z) < 0.45) return true;
    }
    return false;
  }

  private showHp(id: string, a: Avatar): void {
    a.setHp(onRing(a.position.x, a.position.z) ? (this.hp.get(id) ?? FIGHT.hpMax) : null, FIGHT.hpMax);
  }

  /** Feet height + facing hint from where the avatar is and what it is doing. */
  private place(a: Avatar): void {
    const p = a.position;
    if (a.emote === 'sit') {
      const seat = this.cardSeats.find((s) => Math.hypot(s.x - p.x, s.z - p.z) < 0.35) ?? this.nearestSeat(p.x, p.z, 2.2);
      if (seat) {
        p.y = seat.y;
        a.faceHint = seat.facing;
        return;
      }
    }
    if (onStage(p.x, p.z)) {
      p.y = STAGE.height;
      a.faceHint = 0; // performers turn to the crowd
    } else if (onRing(p.x, p.z)) {
      p.y = RING.height;
      a.faceHint = null;
    } else {
      p.y = 0;
      a.faceHint = null;
    }
  }

  setSelf(member: Member): void {
    this.selfId = member.id;
    if (!this.local) {
      this.local = new Avatar(member.name, member.look, true);
      this.group.add(this.local.root);
    }
    this.local.setPoolGroup(this.poolGroups.get(member.id) ?? null);
    this.local.position.set(member.x, 0, member.z);
    this.localPrev.copy(this.local.position);
  }

  sync(members: Member[], hostId: string | null): void {
    this.hostId = hostId;
    const seen = new Set<string>();
    for (const m of members) {
      if (m.id === this.selfId) {
        this.local?.setName(m.name);
        this.local?.setHost(m.id === hostId);
        this.local?.setBadges({ mic: m.mic, dj: m.id === this.djId });
        this.local?.setDrink(m.drink);
        this.hp.set(m.id, m.hp);
        continue;
      }
      seen.add(m.id);
      let r = this.remotes.get(m.id);
      if (!r) {
        const avatar = new Avatar(m.name, m.look);
        avatar.setPoolGroup(this.poolGroups.get(m.id) ?? null);
        avatar.position.set(m.x, 0, m.z);
        r = {
          avatar,
          target: new THREE.Vector3(m.x, 0, m.z),
          prev: new THREE.Vector3(m.x, 0, m.z),
          path: new PositionBuffer(1000 / LIMITS.positionHz),
        };
        this.remotes.set(m.id, r);
        this.group.add(avatar.root);
        this.applyEmote(avatar, m.emote);
        if (m.hp === 0) avatar.playHit(FIGHT.koMs / 1000);
      }
      r.avatar.setName(m.name);
      r.avatar.setHost(m.id === hostId);
      r.avatar.setBadges({ mic: m.mic, dj: m.id === this.djId });
      r.avatar.setDrink(m.drink);
      this.hp.set(m.id, m.hp);
    }
    for (const [id, r] of this.remotes) {
      if (!seen.has(id)) {
        r.avatar.dispose();
        this.remotes.delete(id);
      }
    }
    this.local?.setHost(this.selfId === this.hostId);
  }

  /** `at`: server time of the broadcast; each entry's `t` says when that member was there. */
  applyPositions(batch: { id: string; x: number; z: number; t?: number }[], at?: number): void {
    const now = performance.now();
    if (at !== undefined) this.serverTime.observe(at, now);
    for (const p of batch) {
      const r = this.remotes.get(p.id);
      if (!r) continue;
      r.target.set(p.x, 0, p.z);
      r.path.push(this.serverTime.toLocal(p.t, now), p.x, p.z, r.avatar.position, now);
    }
  }

  setEmote(memberId: string, emote: EmoteState): void {
    if (memberId === this.selfId) return; // local emotes are applied optimistically
    const r = this.remotes.get(memberId);
    if (r) this.applyEmote(r.avatar, emote);
  }

  private applyEmote(avatar: Avatar, emote: EmoteState): void {
    if (!emote) avatar.setEmote(null);
    else avatar.setEmote(emote.id, Math.max(0, (this.serverNow() - emote.at) / 1000));
  }

  say(memberId: string | null, text: string): void {
    if (!memberId) return;
    if (memberId === this.selfId) this.local?.say(text);
    else this.remotes.get(memberId)?.avatar.say(text);
  }

  count(): number {
    return this.remotes.size + (this.local ? 1 : 0);
  }

  updateRemotes(dt: number, t: number, camera: THREE.PerspectiveCamera, detailDistance: number): void {
    const now = performance.now();
    camera.updateMatrixWorld();
    this.remotesMoving = false;
    this.view.setFromProjectionMatrix(this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const [id, r] of this.remotes) {
      r.prev.copy(r.avatar.position);
      const pos = r.avatar.position;
      if (r.path.draw(now, this.drawn)) {
        pos.x = this.drawn.x;
        pos.z = this.drawn.z;
      }
      this.place(r.avatar);
      this.avatarBounds.center.set(pos.x, pos.y + 1.5, pos.z);
      const visible = this.view.intersectsSphere(this.avatarBounds);
      r.avatar.root.visible = visible;
      if (!visible) {
        r.avatar.updatePosition(dt);
        continue;
      }
      this.showHp(id, r.avatar);
      if (pos.distanceToSquared(r.prev) > 1e-8) this.remotesMoving = true;
      r.avatar.setViewDistance(pos.distanceToSquared(camera.position), detailDistance);
      const vx = (r.avatar.position.x - r.prev.x) / Math.max(dt, 1e-3);
      const vz = (r.avatar.position.z - r.prev.z) / Math.max(dt, 1e-3);
      r.avatar.animate(dt, t, vx, vz);
    }
  }

  updateLocal(dt: number, t: number): void {
    if (this.local) {
      const p = this.local.position;
      this.localVel.set((p.x - this.localPrev.x) / Math.max(dt, 1e-3), 0, (p.z - this.localPrev.z) / Math.max(dt, 1e-3));
      this.localPrev.copy(p);
      this.place(this.local);
      if (this.selfId) this.showHp(this.selfId, this.local);
      this.local.animate(dt, t, this.localVel.x, this.localVel.z);
    }
  }

  dispose(): void {
    this.local?.dispose();
    this.local = null;
    for (const r of this.remotes.values()) r.avatar.dispose();
    this.remotes.clear();
    this.hp.clear();
  }
}
