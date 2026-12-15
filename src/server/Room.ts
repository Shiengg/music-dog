import { CardTable } from './cards/CardTable';
import type { CardTableView } from '../shared/cardTable';
import { createHash, timingSafeEqual } from 'node:crypto';
import { nanoid } from 'nanoid';
import { PoolMatch } from './PoolMatch';
import { nearPool } from '../shared/pool';
import { playbackPosition, playbackTimeAt } from '../shared/playbackTime';
import { planTransition, type AudioAnalysis, type Transition } from './beatMix';
import { linkSource, type LinkAudioProvider } from './LinkAudio';
import {
  DJ_FX,
  DJ_SPOT,
  EMOTE_IDS,
  FIGHT,
  JUMP,
  KICK_VOTE_MS,
  ACCESS_MODES,
  atBar,
  atBarStool,
  watchSideAt,
  CHEERS,
  DRINKS,
  REACTIONS,
  type AccessMode,
  type AccessRequest,
  type Cheers,
  type DrinkId,
  type JoinRequest,
  type PlaylistAdded,
  LIMITS,
  MIX_DEFAULT,
  MIX_LEAD_MS,
  MIX_OPTIONS,
  majority,
  normalizeLook,
  onRing,
  onStage,
  ROOM_BOUNDS,
  type Ack,
  type DjFx,
  type KickVote,
  type AvatarLook,
  type ChatMessage,
  type EmoteId,
  type Member,
  type Playback,
  type QueueItem,
  type RoomSnapshot,
  type ServerToClientEvents,
  type Votes,
  type WatchMedia,
  type WatchSide,
  type WatchStatus,
} from '../shared/protocol';

export type RoomEmit = <E extends keyof ServerToClientEvents>(
  event: E,
  ...args: Parameters<ServerToClientEvents[E]>
) => void;

export type NewItem = Omit<QueueItem, 'id' | 'addedBy' | 'addedByName'>;

export type RoomHooks = {
  /** Disconnect a member who was voted out. */
  kick?(memberId: string): void;
  /** Send to one socket (members or people waiting at the door). */
  send?(socketId: string, event: 'access:requests' | 'access:result', payload: unknown): void;
  /** Is this YouTube stream still on air? Null when YouTube could not be asked. */
  isLive?(videoId: string): Promise<boolean | null>;
  cardState?(memberId: string, view: CardTableView): void;
  watchMedia?(memberId: string, media: WatchMedia): void;
  /** AutoMix for pasted links: analysis and a direct audio stream for queued tracks. */
  linkAudio?: LinkAudioProvider;
};

/** How many tracks ahead (plus the one playing) get their audio prepared for AutoMix. */
export const LINK_AUDIO_LOOKAHEAD = 4;

/** How often a playing livestream is checked for having ended. */
export const LIVE_CHECK_MS = 60_000;

/** How long a dropped member can come back without the password / the host's OK. */
const REJOIN_TTL_MS = 10 * 60_000;
const PENDING_MAX = 20;

function hashPassword(p: string): Buffer {
  return createHash('sha256').update(p).digest();
}

/** Errors from these codes belong to the video itself, not the reporting client. */
export const FATAL_MEDIA_ERRORS = new Set(['yt:2', 'yt:100', 'yt:101', 'yt:150', 'sc:load', 'upload:load']);

export class Room {
  readonly diagnosticId = nanoid(10);
  readonly members = new Map<string, Member>();
  hostId: string | null = null;
  queue: QueueItem[] = [];
  playback: Playback = { item: null, startedAt: 0, pausedAt: null, duration: null };
  readonly chat: ChatMessage[] = [];
  emptySince: number | null = null;

  private readonly voters = new Set<string>();
  /** Members whose player failed on the current item. One broken browser must not skip for everyone. */
  private readonly failed = new Set<string>();
  private readonly streamFailures = new Set<string>();
  private readonly audioAnalyses = new WeakMap<QueueItem, AudioAnalysis>();
  private readonly audioRequested = new WeakSet<QueueItem>();
  private disposed = false;
  /** Members whose position changed since the last broadcast → when they were there (server clock). */
  private readonly dirtyPositions = new Map<string, number>();
  private endTimer: ReturnType<typeof setTimeout> | null = null;
  djId: string | null = null;
  access: AccessMode = 'open';
  private passHash: Buffer | null = null;
  /** People knocking (approve mode), by socket id. */
  private readonly pending = new Map<string, AccessRequest>();
  private readonly approved = new Set<string>();
  /** Rejoin tokens: token → expiry (null while the member is in the room). */
  private readonly tokens = new Map<string, number | null>();
  private readonly memberToken = new Map<string, string>();
  private readonly cheers = new Map<string, { c: Cheers; timer: ReturnType<typeof setTimeout> }>();
  /** AutoMix crossfade length in seconds (0 = off). */
  mixSec: number = MIX_DEFAULT;
  private mixClearTimer: ReturnType<typeof setTimeout> | null = null;
  kickVote: KickVote | null = null;
  private kickTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly lastPunch = new Map<string, number>();
  private readonly lastJump = new Map<string, number>();
  private liveTimer: ReturnType<typeof setInterval> | null = null;
  private readonly sofas = new Map<WatchSide, Room>();
  private readonly watchClients = new Set<string>();
  private readonly pendingSofaUpdates = new Set<WatchSide>();
  private readonly koUntil = new Map<string, number>();
  private readonly koTimers = new Set<ReturnType<typeof setTimeout>>();

  readonly pool: PoolMatch;
  readonly cards: CardTable;
  private cardPlacements = new Map<string, ReturnType<CardTable['placements']>[number][1]>();

  constructor(
    readonly id: string,
    private readonly emit: RoomEmit,
    private readonly now: () => number = Date.now,
    private readonly hooks: RoomHooks = {},
  ) {
    this.emptySince = now();
    this.pool = new PoolMatch((state) => this.emit('pool:state', state));
    this.cards = new CardTable(() => this.updateCardTable());
  }

  // ---------- membership ----------

  join(id: string, rawName: string, rawLook: unknown, watchEnabled = false, resumeCards?: string): Member {
    const name = sanitizeName(rawName);
    const look = sanitizeLook(rawLook);
    const member: Member = {
      id,
      name,
      look,
      // Spawn on the rug facing the screen, with room behind for the third-person camera.
      x: -7 + Math.random() * 14,
      z: 6 + Math.random() * 6,
      joinedAt: this.now(),
      emote: null,
      mic: false,
      hp: FIGHT.hpMax,
      drink: null,
    };
    this.members.set(id, member);
    if (watchEnabled) this.watchClients.add(id);
    this.emptySince = null;
    const token = nanoid(18);
    this.tokens.set(token, null);
    this.memberToken.set(id, token);
    if (!this.hostId) {
      this.hostId = id;
      this.sendRequests();
    }
    if (resumeCards) this.cards.rejoin(member, resumeCards);
    this.emitMembers();
    this.system(`${name} đã vào phòng`);
    this.emitVotes();
    return member;
  }

  leave(id: string): void {
    const member = this.members.get(id);
    if (!member) return;
    this.leaveSofa(id, false);
    this.pool.leave(id);
    this.watchClients.delete(id);
    this.members.delete(id);
    const token = this.memberToken.get(id);
    this.memberToken.delete(id);
    const canRejoin = token && this.tokens.has(token);
    if (canRejoin) this.tokens.set(token, this.now() + REJOIN_TTL_MS);
    this.cards.depart(id, canRejoin ? token : undefined);
    this.voters.delete(id);
    this.failed.delete(id);
    this.streamFailures.delete(id);
    this.dirtyPositions.delete(id);
    this.lastPunch.delete(id);
    this.lastJump.delete(id);
    this.koUntil.delete(id);
    if (this.djId === id) this.setDj(null);
    if (this.kickVote) {
      if (this.kickVote.targetId === id) this.endKick(null);
      else {
        this.kickVote.yes = this.kickVote.yes.filter((v) => v !== id);
        this.checkKick();
      }
    }
    if (this.hostId === id) {
      const next = [...this.members.values()].sort((a, b) => a.joinedAt - b.joinedAt)[0];
      this.hostId = next?.id ?? null;
      if (next) this.system(`${next.name} giờ là chủ phòng`);
      this.sendRequests();
    }
    if (this.members.size === 0) this.emptySince = this.now();
    this.emitMembers();
    this.system(`${member.name} đã rời phòng`);
    this.checkVotes();
    this.checkFailures();
    this.emitVotes();
  }

  snapshot(selfId: string): RoomSnapshot {
    return {
      roomId: this.id,
      pool: this.pool.snapshot(),
      cards: this.cards.snapshot(selfId),
      selfId,
      hostId: this.hostId,
      members: [...this.members.values()],
      queue: this.queue,
      playback: this.playback,
      votes: this.votes(),
      watch: this.watchStatus(),
      chat: this.chat,
      serverTime: this.now(),
      djId: this.djId,
      kick: this.kickVote,
      mixSec: this.mixSec,
      access: this.access,
      requests: selfId === this.hostId ? [...this.pending.values()] : [],
      rejoinToken: this.memberToken.get(selfId) ?? '',
    };
  }

  private updateCardTable(): void {
    const next = new Map(this.cards.placements());
    for (const member of this.members.values()) {
      const before = this.cardPlacements.get(member.id);
      const seat = next.get(member.id);
      if (seat && (seat.x !== before?.x || seat.z !== before?.z)) {
        member.x = seat.x;
        member.z = seat.z;
        this.pool.leave(member.id);
        this.setEmote(member, { id: 'sit', at: this.now() });
        this.dirtyPositions.set(member.id, this.now());
      } else if (before && !seat) {
        member.x = before.exitX;
        member.z = before.exitZ;
        this.setEmote(member, null);
        this.dirtyPositions.set(member.id, this.now());
      }
      this.hooks.cardState?.(member.id, this.cards.snapshot(member.id));
    }
    this.cardPlacements = next;
  }

  // ---------- movement ----------

  move(id: string, x: number, z: number, t?: number): void {
    const member = this.members.get(id);
    if (!member || this.cardPlacements.has(id) || !Number.isFinite(x) || !Number.isFinite(z)) return;
    const nx = clamp(x, ROOM_BOUNDS.minX, ROOM_BOUNDS.maxX);
    const nz = clamp(z, ROOM_BOUNDS.minZ, ROOM_BOUNDS.maxZ);
    // Walking cancels other emotes. Jumping can continue while the avatar moves.
    if (member.emote && member.emote.id !== 'jump' && Math.hypot(nx - member.x, nz - member.z) > 0.05) {
      this.setEmote(member, null);
    }
    member.x = nx;
    member.z = nz;
    if (!nearPool(nx, nz)) this.pool.leave(id);
    // The client's timestamp keeps remote walks evenly paced; never trust it beyond a second old or ahead.
    const now = this.now();
    this.dirtyPositions.set(id, t !== undefined && Number.isFinite(t) ? clamp(t, now - 1000, now) : now);
    // Walking away from the decks hands them back.
    if (this.djId === id && Math.hypot(nx - DJ_SPOT.x, nz - DJ_SPOT.z) > 2.5) this.setDj(null);
    // Health only matters in the ring: stepping out heals you (unless you are knocked out).
    if (member.hp < FIGHT.hpMax && !onRing(nx, nz) && !this.isKo(id)) this.setHp(member, FIGHT.hpMax);
  }

  // ---------- voice ----------

  setMic(id: string, on: unknown): void {
    const member = this.members.get(id);
    if (!member || typeof on !== 'boolean' || member.mic === on) return;
    member.mic = on;
    this.emit('mic', { memberId: id, on });
  }

  // ---------- fighting ----------

  isKo(id: string): boolean {
    return (this.koUntil.get(id) ?? 0) > this.now();
  }

  /** A jump: pure show, relayed so everyone sees it. Not while seated or knocked out. */
  jump(id: string): void {
    const m = this.members.get(id);
    if (!m || this.isKo(id) || m.emote?.id === 'sit') return;
    const t = this.now();
    if (t - (this.lastJump.get(id) ?? 0) < JUMP.cooldownMs) return;
    this.lastJump.set(id, t);
    this.emit('jump', { memberId: id });
  }

  /**
   * A punch from `id` facing `dir`. Hits the nearest person in front within reach.
   * In the ring both fighters lose health (KO at 0); anywhere else it is just a shove.
   */
  punch(id: string, dir: unknown): void {
    const a = this.members.get(id);
    if (!a || typeof dir !== 'number' || !Number.isFinite(dir)) return;
    const t = this.now();
    if (t - (this.lastPunch.get(id) ?? 0) < FIGHT.cooldownMs || this.isKo(id) || a.emote?.id === 'sit') return;
    this.lastPunch.set(id, t);
    this.emit('punch', { memberId: id, dir });
    const fx = Math.sin(dir);
    const fz = Math.cos(dir);
    let victim: Member | null = null;
    let best: number = FIGHT.range;
    for (const m of this.members.values()) {
      if (m.id === id || this.isKo(m.id) || m.emote?.id === 'sit' || m.id === this.djId) continue;
      const dx = m.x - a.x;
      const dz = m.z - a.z;
      const d = Math.hypot(dx, dz);
      if (d > best || d < 1e-3) continue;
      if ((dx * fx + dz * fz) / d < FIGHT.cone) continue;
      // Platforms are separate worlds: no punching up onto the stage or across the ring ropes.
      if (onStage(a.x, a.z) !== onStage(m.x, m.z) || onRing(a.x, a.z) !== onRing(m.x, m.z)) continue;
      best = d;
      victim = m;
    }
    if (!victim) return;
    const d = Math.max(1e-3, Math.hypot(victim.x - a.x, victim.z - a.z));
    const dirX = (victim.x - a.x) / d;
    const dirZ = (victim.z - a.z) / d;
    const ring = onRing(a.x, a.z) && onRing(victim.x, victim.z);
    let damage = 0;
    let ko = false;
    if (ring) {
      damage = FIGHT.dmgMin + Math.floor(Math.random() * (FIGHT.dmgMax - FIGHT.dmgMin + 1));
      victim.hp = Math.max(0, victim.hp - damage);
      if (victim.hp === 0) {
        ko = true;
        this.koUntil.set(victim.id, t + FIGHT.koMs);
        const vid = victim.id;
        const timer = setTimeout(() => {
          this.koTimers.delete(timer);
          const v = this.members.get(vid);
          if (v) this.setHp(v, FIGHT.hpMax);
        }, FIGHT.koMs);
        this.koTimers.add(timer);
        this.system(`🥊 ${a.name} đã hạ knock-out ${victim.name}!`);
      }
    }
    if (victim.emote) this.setEmote(victim, null);
    this.emit('hit', { attackerId: id, victimId: victim.id, dirX, dirZ, damage, hp: victim.hp, ko });
    if (victim.drink) {
      // Taking a punch with a drink in hand: there goes the drink.
      victim.drink = null;
      this.emit('drink', { memberId: victim.id, drink: null, spilled: true });
    }
  }

  private setHp(member: Member, hp: number): void {
    member.hp = hp;
    this.emit('hp', { memberId: member.id, hp });
  }

  // ---------- DJ ----------

  canControl(id: string): boolean {
    return id === this.hostId || (id === this.djId && this.djId !== null);
  }

  claimDj(id: string): void {
    const m = this.members.get(id);
    if (!m || this.djId) return;
    if (!onStage(m.x, m.z) || Math.hypot(m.x - DJ_SPOT.x, m.z - DJ_SPOT.z) > 3.2) return;
    this.setDj(id);
  }

  leaveDj(id: string): void {
    if (this.djId === id) this.setDj(null);
  }

  djFx(id: string, fx: unknown): void {
    if (id !== this.djId || typeof fx !== 'string' || !(DJ_FX as readonly string[]).includes(fx)) return;
    this.emit('dj:fx', { fx: fx as DjFx, by: id });
  }

  private setDj(id: string | null): void {
    if (this.djId === id) return;
    const prev = this.djId ? this.members.get(this.djId) : null;
    this.djId = id;
    this.emit('dj:update', id);
    const next = id ? this.members.get(id) : null;
    if (next) this.system(`🎧 ${next.name} đã lên làm DJ!`);
    else if (prev) this.system(`${prev.name} đã rời bàn DJ`);
  }

  // ---------- vote kick ----------

  startKick(id: string, targetId: unknown): Ack {
    const by = this.members.get(id);
    if (!by) return { ok: false, error: 'Bạn chưa vào phòng' };
    if (typeof targetId !== 'string' || !this.members.has(targetId)) return { ok: false, error: 'Không tìm thấy người này' };
    if (targetId === id) return { ok: false, error: 'Không tự kick mình được' };
    if (this.kickVote) return { ok: false, error: 'Đang có một cuộc vote kick khác' };
    const target = this.members.get(targetId)!;
    this.kickVote = {
      targetId,
      targetName: target.name,
      byName: by.name,
      yes: [id],
      needed: this.kickNeeded(),
      endsAt: this.now() + KICK_VOTE_MS,
    };
    this.system(`🗳️ ${by.name} muốn kick ${target.name} — mọi người vote nhé`);
    this.kickTimer = setTimeout(() => {
      this.kickTimer = null;
      if (this.kickVote) {
        this.system(`Vote kick ${this.kickVote.targetName} không đủ phiếu`);
        this.endKick(null);
      }
    }, KICK_VOTE_MS);
    this.emit('kick:update', this.kickVote);
    this.checkKick();
    return { ok: true };
  }

  voteKick(id: string, yes: unknown): void {
    const v = this.kickVote;
    if (!v || !this.members.has(id) || id === v.targetId || typeof yes !== 'boolean') return;
    const has = v.yes.includes(id);
    if (yes && !has) v.yes.push(id);
    else if (!yes && has) v.yes = v.yes.filter((x) => x !== id);
    else return;
    this.emit('kick:update', v);
    this.checkKick();
  }

  /** More than half of everyone except the person on trial. */
  private kickNeeded(): number {
    return majority(this.members.size - 1);
  }

  private checkKick(): void {
    const v = this.kickVote;
    if (!v) return;
    v.needed = this.kickNeeded();
    if (v.yes.length >= v.needed) {
      const target = this.members.get(v.targetId);
      this.endKick(null);
      if (target) {
        const token = this.memberToken.get(target.id);
        if (token) this.tokens.delete(token); // no sneaking back in with the reconnect pass
        this.system(`👋 ${target.name} đã bị mời ra khỏi phòng`);
        this.hooks.kick?.(target.id);
        this.leave(target.id);
      }
    } else this.emit('kick:update', v);
  }

  private endKick(_: null): void {
    if (this.kickTimer) clearTimeout(this.kickTimer);
    this.kickTimer = null;
    this.kickVote = null;
    this.emit('kick:update', null);
  }

  emote(id: string, emote: unknown): void {
    const member = this.members.get(id);
    if (!member || this.cardPlacements.has(id)) return;
    if (emote === null) {
      if (member.emote) this.setEmote(member, null);
      return;
    }
    if (typeof emote !== 'string' || !EMOTE_IDS.has(emote)) return;
    this.setEmote(member, { id: emote as EmoteId, at: this.now() });
  }

  private setEmote(member: Member, emote: Member['emote']): void {
    member.emote = emote;
    this.emit('emote', { memberId: member.id, emote });
    const side = emote?.id === 'sit' && this.watchClients.has(member.id) ? watchSideAt(member.x, member.z) : null;
    if (side) this.joinSofa(member, side);
    else this.leaveSofa(member.id);
  }

  private sofaFor(memberId: string): [WatchSide, Room] | undefined {
    for (const entry of this.sofas) {
      if (entry[1].members.has(memberId)) return entry;
    }
  }

  /** Resolve a media action against the session the client's controls were showing. */
  mediaRoom(memberId: string, target: unknown): Room | undefined {
    if (!this.members.has(memberId)) return;
    const sofa = this.sofaFor(memberId);
    if (target === true || target === 'left' || target === 'right') {
      if (sofa && (target === true || sofa[0] === target)) return sofa[1];
    } else if (!sofa && (target === false || target === undefined)) return this;
  }

  leaveWatch(memberId: string): void {
    const member = this.members.get(memberId);
    if (member && this.sofaFor(memberId)) this.setEmote(member, null);
  }

  private watchStatus(): WatchStatus {
    const preview = (side: WatchSide) => {
      const sofa = this.sofas.get(side);
      return { viewers: sofa?.members.size ?? 0, item: sofa?.playback.item ?? null };
    };
    const sides = { left: preview('left'), right: preview('right') };
    return {
      viewers: sides.left.viewers + sides.right.viewers,
      item: sides.right.item ?? sides.left.item,
      sides,
    };
  }

  private watchMedia(side?: WatchSide): WatchMedia {
    return { sofa: side !== undefined, side, controllerId: this.hostId, queue: this.queue,
      playback: this.playback, votes: this.votes(), mixSec: this.mixSec };
  }

  private joinSofa(member: Member, side: WatchSide): void {
    const previous = this.sofaFor(member.id);
    if (previous?.[0] === side) return;
    if (previous) this.leaveSofa(member.id, false);

    let sofa = this.sofas.get(side);
    if (!sofa) {
      sofa = new Room(`${this.id}:sofa:${side}`, (event: keyof ServerToClientEvents, ..._args: unknown[]) => {
        if (event === 'queue:update' || event === 'playback:update' || event === 'votes:update' ||
            event === 'members:update' || event === 'mix:update') this.queueSofaUpdate(side);
      }, this.now, { isLive: this.hooks.isLive, linkAudio: this.hooks.linkAudio });
      this.sofas.set(side, sofa);
    }
    sofa.join(member.id, member.name, member.look);
    this.voters.delete(member.id);
    this.failed.delete(member.id);
    this.streamFailures.delete(member.id);
    this.checkVotes();
    this.checkFailures();
    this.emitVotes();
  }

  private leaveSofa(id: string, notify = true): void {
    const entry = this.sofaFor(id);
    if (!entry) return;
    const [side, sofa] = entry;
    sofa.leave(id);
    if (!sofa.members.size) {
      sofa.dispose();
      this.sofas.delete(side);
    }
    if (notify) {
      this.hooks.watchMedia?.(id, this.watchMedia());
      this.emitVotes();
    }
  }

  private queueSofaUpdate(side: WatchSide): void {
    if (this.pendingSofaUpdates.has(side)) return;
    this.pendingSofaUpdates.add(side);
    queueMicrotask(() => {
      if (!this.pendingSofaUpdates.delete(side)) return;
      const sofa = this.sofas.get(side);
      if (sofa) {
        const media = sofa.watchMedia(side);
        for (const id of sofa.members.keys()) this.hooks.watchMedia?.(id, media);
      }
      this.emit('watch:status', this.watchStatus());
    });
  }

  flushPositions(): void {
    if (this.dirtyPositions.size === 0) return;
    const batch: { id: string; x: number; z: number; t: number }[] = [];
    for (const [id, t] of this.dirtyPositions) {
      const m = this.members.get(id);
      if (m) batch.push({ id, x: round2(m.x), z: round2(m.z), t: Math.round(t) });
    }
    this.dirtyPositions.clear();
    if (batch.length) this.emit('positions', batch, this.now());
  }

  // ---------- chat ----------

  say(id: string, rawText: string): Ack {
    const member = this.members.get(id);
    if (!member) return { ok: false, error: 'Bạn chưa vào phòng' };
    const text = sanitizeText(rawText, LIMITS.chatMax);
    if (!text) return { ok: false, error: 'Tin nhắn trống' };
    this.pushChat({ id: nanoid(10), kind: 'user', memberId: id, name: member.name, text, at: this.now() });
    return { ok: true };
  }

  system(text: string): void {
    this.pushChat({ id: nanoid(10), kind: 'system', memberId: null, name: '', text, at: this.now() });
  }

  private pushChat(msg: ChatMessage): void {
    this.chat.push(msg);
    if (this.chat.length > LIMITS.chatHistory) this.chat.splice(0, this.chat.length - LIMITS.chatHistory);
    this.emit('chat:msg', msg);
  }

  // ---------- queue ----------

  canAdd(memberId: string): string | null {
    if (!this.members.has(memberId)) return 'Bạn chưa vào phòng';
    if (this.queue.length >= LIMITS.queueMax) return 'Hàng đợi đã đầy';
    const mine = this.queue.filter((q) => q.addedBy === memberId).length;
    if (mine >= LIMITS.queuePerUser) return `Mỗi người tối đa ${LIMITS.queuePerUser} bài trong hàng đợi`;
    return null;
  }

  hasAudioUpload(id: string): boolean {
    return !this.disposed && [this.playback.item, this.playback.mix?.item, ...this.queue]
      .some((item) => item?.source === 'upload' && item.mediaId === id);
  }

  add(memberId: string, item: NewItem, analysis?: AudioAnalysis): Ack {
    const err = this.canAdd(memberId);
    if (err) return { ok: false, error: err };
    const member = this.members.get(memberId)!;
    const full: QueueItem = { ...item, id: nanoid(10), addedBy: memberId, addedByName: member.name };
    if (analysis) this.audioAnalyses.set(full, analysis);
    this.queue.push(full);
    this.queueChanged();
    if (!this.playback.item) this.advance();
    else {
      this.system(`${member.name} đã thêm “${full.title}”`);
      if (this.queue.length === 1) this.scheduleEnd(); // there is now something to mix into
    }
    return { ok: true };
  }

  /**
   * A pasted playlist: as many of `items` as fit (room and per-person limits), in order, with one
   * queue update and one chat line. `more`: the playlist itself had more tracks than `items`.
   */
  addMany(memberId: string, items: NewItem[], title: string, more: boolean): Ack<PlaylistAdded> {
    const err = this.canAdd(memberId);
    if (err) return { ok: false, error: err };
    const member = this.members.get(memberId)!;
    const mine = this.queue.filter((q) => q.addedBy === memberId).length;
    const roomLeft = LIMITS.queueMax - this.queue.length;
    const mineLeft = LIMITS.queuePerUser - mine;
    const n = Math.min(items.length, roomLeft, mineLeft);
    const cut: PlaylistAdded['cut'] =
      n < items.length ? (roomLeft <= mineLeft ? 'full' : 'yours') : more ? 'playlist' : null;
    const wasEmpty = this.queue.length === 0;
    const batch = { id: nanoid(8), title };
    for (const item of items.slice(0, n)) {
      this.queue.push({ ...item, id: nanoid(10), addedBy: memberId, addedByName: member.name, batch });
    }
    this.queueChanged();
    this.system(`${member.name} đã thêm ${n} bài từ playlist “${title}”`);
    if (!this.playback.item) this.advance();
    else if (wasEmpty) this.scheduleEnd(); // there is now something to mix into
    return { ok: true, data: { added: n, title, cut } };
  }

  /**
   * Drop the rest of a pasted playlist in one go. Like single tracks, anyone may (the room sees
   * who did). If the playing track is from it too, it is skipped when this person could skip it
   * anyway: whoever added it, the host or the DJ.
   */
  removeBatch(memberId: string, batchId: string): void {
    const member = this.members.get(memberId);
    if (!member || !batchId) return;
    const dropped = this.queue.filter((q) => q.batch?.id === batchId);
    const removedHead = this.queue[0]?.batch?.id === batchId;
    const cur = this.playback.item;
    const skipCurrent =
      cur?.batch?.id === batchId && (cur.addedBy === memberId || this.canControl(memberId));
    if (!dropped.length && !skipCurrent) return;
    const sample = dropped[0] ?? cur!;
    const { title } = sample.batch!;
    if (dropped.length) {
      this.queue = this.queue.filter((q) => q.batch?.id !== batchId);
      this.queueChanged();
      const whose = sample.addedBy === memberId ? '' : `, ${sample.addedByName} chọn`;
      this.system(`${member.name} đã bỏ playlist “${title}” (${dropped.length} bài${whose})`);
    }
    if (skipCurrent) this.advance(`${member.name} đã bỏ qua playlist “${title}”`);
    else if (removedHead) this.scheduleEnd();
  }

  remove(memberId: string, itemId: string): void {
    const idx = this.queue.findIndex((q) => q.id === itemId);
    if (idx < 0) return;
    const member = this.members.get(memberId);
    if (!member) return;
    // Anyone can drop a track that hasn't played yet; say who did, so it stays friendly.
    const item = this.queue[idx];
    this.queue.splice(idx, 1);
    this.queueChanged();
    if (item.addedBy !== memberId) this.system(`${member.name} đã bỏ “${item.title}” (${item.addedByName} chọn) khỏi hàng đợi`);
    if (idx === 0) this.scheduleEnd();
  }

  // ---------- playback ----------

  /** Seconds into the current track according to the server clock. */
  position(): number {
    if (!this.playback.item) return 0;
    return Math.max(0, playbackPosition(this.playback, this.now()));
  }

  /**
   * Move to the next queued track. With `mix`, the current track keeps playing and fades out
   * under the new one (AutoMix); otherwise it is a hard cut.
   */
  advance(reason?: string, mix = false, beat?: Transition): void {
    this.clearEndTimer();
    this.clearMixTimer();
    this.voters.clear();
    this.failed.clear();
    this.streamFailures.clear();
    const cur = this.playback;
    const next = this.queue.shift() ?? null;
    let fade: Playback['mix'] = null;
    let startedAt = this.now() + LIMITS.trackLeadInMs;
    // No crossfade into or out of a livestream: it has no clock to line the fade up with.
    if (mix && next && cur.item && cur.pausedAt === null && !cur.item.live && !next.live) {
      startedAt = beat ? playbackTimeAt(cur, beat.exit) : this.now() + MIX_LEAD_MS;
      // Fade over the chosen length, but never past the end of the outgoing track.
      let fadeMs = (beat?.seconds ?? (this.mixSec || MIX_DEFAULT)) * 1000;
      if (cur.duration !== null) fadeMs = Math.min(fadeMs, playbackTimeAt(cur, cur.duration) - startedAt);
      if (fadeMs >= 1000) {
        // The outgoing track's own timeline (its cue), so clients can keep it in sync while it fades.
        fade = { item: cur.item, startedAt: cur.startedAt, fadeMs, ...(cur.beatMix && { beatMix: cur.beatMix }) };
        this.mixClearTimer = setTimeout(() => {
          // Done fading: late joiners no longer need the outgoing track. (No emit: nothing to do for clients.)
          this.mixClearTimer = null;
          if (this.playback.mix === fade) this.playback = { ...this.playback, mix: null };
        }, startedAt + fadeMs - this.now());
      } else startedAt = this.now() + LIMITS.trackLeadInMs;
    }
    this.playback = {
      item: next,
      startedAt,
      pausedAt: null,
      duration: next ? this.audioAnalyses.get(next)?.duration ?? null : null,
      mix: fade,
      ...(beat && fade && {
        beatMix: {
          cue: beat.cue, rate: beat.rate, seconds: fade.fadeMs / 1000,
          ...(beat.ramp && { ramp: beat.ramp }),
          ...(beat.swap !== undefined && beat.swap < fade.fadeMs / 1000 - 0.5 && { swap: beat.swap }),
        },
      }),
    };
    if (reason) this.system(reason);
    this.queueChanged();
    this.emit('playback:update', this.playback);
    this.emitVotes();
    if (next) this.system(`${next.live ? 'Đang phát trực tiếp' : 'Đang phát'}: “${next.title}” — ${next.addedByName} chọn`);
    if (next && fade && beat?.kind === 'beat') {
      const from = this.audioAnalyses.get(fade.item)?.bpm;
      const to = this.audioAnalyses.get(next)?.bpm;
      this.system(from && to ? `AutoMix khớp nhịp ${Math.round(from)} → ${Math.round(to)} BPM` : 'AutoMix khớp nhịp');
    }
    this.watchLive();
    if (this.playback.duration !== null) this.scheduleEnd();
  }

  /** While a livestream plays, ask YouTube now and then whether it is still on air; move on when not. */
  private watchLive(): void {
    if (this.liveTimer) clearInterval(this.liveTimer);
    this.liveTimer = null;
    const item = this.playback.item;
    const isLive = this.hooks.isLive;
    if (!item?.live || !isLive) return;
    let misses = 0;
    let asking = false;
    const timer = setInterval(() => {
      if (asking) return;
      asking = true;
      void isLive(item.mediaId)
        .then((live) => {
          if (this.liveTimer !== timer || this.playback.item !== item || live === null) return;
          if (live) {
            misses = 0;
            return;
          }
          // Two misses in a row: one odd answer must not cut a stream that is still going.
          if (++misses >= 2) this.advance(`Buổi phát trực tiếp “${item.title}” đã kết thúc`);
        })
        .finally(() => {
          asking = false;
        });
    }, LIVE_CHECK_MS);
    this.liveTimer = timer;
  }

  voteSkip(memberId: string): void {
    const member = this.members.get(memberId);
    const item = this.playback.item;
    if (!member || !item) return;
    if (item.addedBy === memberId) {
      this.advance(`${member.name} đã bỏ qua bài của mình`);
      return;
    }
    if (this.voters.has(memberId)) this.voters.delete(memberId);
    else this.voters.add(memberId);
    this.emitVotes();
    this.checkVotes();
  }

  // ---------- bar: drinks + cheers ----------

  setDrink(id: string, drink: unknown): void {
    const m = this.members.get(id);
    if (!m) return;
    if (drink === null) {
      if (!m.drink) return;
      m.drink = null;
    } else {
      if (!(DRINKS as readonly unknown[]).includes(drink) || !atBar(m.x, m.z) || this.isKo(id)) return;
      m.drink = drink as DrinkId;
    }
    this.emit('drink', { memberId: id, drink: m.drink });
  }

  /** Start a "1, 2, 3, dô!" around this member, or join the one counting down nearby. */
  cheersStart(id: string): void {
    const m = this.members.get(id);
    if (!m || !m.drink || this.isKo(id)) return;
    for (const { c } of this.cheers.values()) {
      if (Math.hypot(c.x - m.x, c.z - m.z) <= CHEERS.radius) {
        if (!c.members.includes(id)) {
          c.members.push(id);
          this.emit('cheers:update', c);
        }
        return;
      }
    }
    const c: Cheers = { id: nanoid(8), byName: m.name, x: m.x, z: m.z, at: this.now() + CHEERS.countdownMs, members: [id] };
    const timer = setTimeout(() => this.cheersGo(c.id), CHEERS.countdownMs);
    this.cheers.set(c.id, { c, timer });
    this.emit('cheers:update', c);
  }

  private cheersGo(cid: string): void {
    const entry = this.cheers.get(cid);
    if (!entry) return;
    this.cheers.delete(cid);
    const { c } = entry;
    // Still here, still holding a drink, still close enough to clink.
    c.members = c.members.filter((mid) => {
      const m = this.members.get(mid);
      return !!m && !!m.drink && Math.hypot(m.x - c.x, m.z - c.z) <= CHEERS.radius + 1.5;
    });
    if (!c.members.length) return;
    if (c.members.length === 1) {
      const guest = this.members.get(c.members[0])!;
      const seated = (m: Member) => m.emote?.id === 'sit' && atBarStool(m.x, m.z);
      if (seated(guest) && ![...this.members.values()].some((m) => m !== guest && seated(m))) c.bartender = true;
    }
    this.emit('cheers:go', c);
    const names = c.members.map((mid) => this.members.get(mid)!.name);
    if (c.bartender) this.system(`🍻 ${names[0]} cụng ly với Linh ở quầy bar! Dô!`);
    else if (names.length === 1) this.system(`🍺 ${names[0]} cụng ly với không khí… uống một mình buồn ghê`);
    else {
      const list = names.length === 2 ? names.join(' và ') : `${names.slice(0, -1).join(', ')} và ${names.at(-1)}`;
      this.system(`🍻 ${list} cụng ly! Dô!`);
    }
  }

  react(id: string, emoji: unknown): void {
    if (!this.members.has(id) || !(REACTIONS as readonly unknown[]).includes(emoji)) return;
    this.emit('react', { memberId: id, emoji: emoji as (typeof REACTIONS)[number] });
  }

  // ---------- who may come in ----------

  /**
   * Gate for `room:join`. An empty room lets anyone in (they become host); a member back from a
   * dropped connection uses their rejoin token.
   */
  admit(socketId: string, req: Partial<JoinRequest>): { ok: true; resumedToken?: string } | { ok: false; code: string; error: string } {
    this.pruneTokens();
    const token = typeof req.token === 'string' ? req.token : '';
    // A replacement socket can arrive before the old transport times out.
    if (token && this.tokens.get(token) === null) {
      for (const [id, current] of this.memberToken) {
        if (current === token && this.cards.seatOf(id) !== null) {
          return { ok: false, code: 'seat-active', error: 'Ghế của bạn vẫn đang kết nối ở cửa sổ khác' };
        }
      }
    }
    if (token && typeof this.tokens.get(token) === 'number') {
      this.tokens.delete(token);
      return { ok: true, resumedToken: token };
    }
    if (this.members.size === 0 || this.access === 'open') return { ok: true };
    if (this.approved.delete(socketId)) return { ok: true };
    if (this.access === 'password') {
      const pw = typeof req.password === 'string' ? req.password.trim() : '';
      if (!pw) return { ok: false, code: 'password', error: 'Phòng này có mật khẩu' };
      if (this.passHash && timingSafeEqual(hashPassword(pw), this.passHash)) return { ok: true };
      return { ok: false, code: 'password', error: 'Sai mật khẩu rồi' };
    }
    // approve: knock and wait
    if (!this.pending.has(socketId)) {
      if (this.pending.size >= PENDING_MAX) return { ok: false, code: 'denied', error: 'Phòng đang có quá nhiều người chờ' };
      this.pending.set(socketId, { id: socketId, name: sanitizeName(req.name), at: this.now() });
      this.sendRequests();
    }
    return { ok: false, code: 'pending', error: 'Đang chờ chủ phòng cho vào…' };
  }

  /** Someone at the door gave up (closed the tab). */
  cancelPending(socketId: string): void {
    this.approved.delete(socketId);
    if (this.pending.delete(socketId)) this.sendRequests();
  }

  setAccess(memberId: string, mode: unknown, password?: unknown): { ok: true } | { ok: false; error: string } {
    if (memberId !== this.hostId) return { ok: false, error: 'Chỉ chủ phòng mới đổi được' };
    if (!(ACCESS_MODES as readonly unknown[]).includes(mode)) return { ok: false, error: 'Chế độ không hợp lệ' };
    const m = mode as AccessMode;
    if (m === 'password') {
      const pw = typeof password === 'string' ? password.trim() : '';
      if (pw.length < 1 || pw.length > 32) return { ok: false, error: 'Mật khẩu 1–32 ký tự' };
      this.passHash = hashPassword(pw);
    } else this.passHash = null;
    const changed = m !== this.access;
    this.access = m;
    if (m !== 'approve') {
      // Leaving approve mode: whoever was waiting gets in.
      for (const id of this.pending.keys()) this.decideFor(id, true);
    }
    if (changed || m === 'password') {
      this.emit('access:update', m);
      const host = this.members.get(memberId)?.name ?? '';
      this.system(
        m === 'open'
          ? `🔓 ${host} đã mở phòng: ai có link cũng vào được`
          : m === 'password'
            ? `🔒 ${host} đã khoá phòng bằng mật khẩu`
            : `🚪 ${host} bật duyệt người vào: người mới phải chờ chủ phòng cho vào`,
      );
    }
    return { ok: true };
  }

  decide(memberId: string, requestId: unknown, allow: unknown): void {
    if (memberId !== this.hostId || typeof requestId !== 'string' || !this.pending.has(requestId)) return;
    this.decideFor(requestId, allow === true);
  }

  private decideFor(requestId: string, allow: boolean): void {
    if (!this.pending.delete(requestId)) return;
    if (allow) this.approved.add(requestId);
    this.hooks.send?.(requestId, 'access:result', allow ? { ok: true } : { ok: false, error: 'Chủ phòng chưa cho vào lần này' });
    this.sendRequests();
  }

  private sendRequests(): void {
    if (this.hostId) this.hooks.send?.(this.hostId, 'access:requests', [...this.pending.values()]);
  }

  private pruneTokens(): void {
    const now = this.now();
    for (const [t, exp] of this.tokens) if (exp !== null && exp < now) this.tokens.delete(t);
  }

  /** Host / DJ: crossfade into the next track right now. */
  mixNow(memberId: string): void {
    if (!this.canControl(memberId) || !this.playback.item || this.playback.pausedAt !== null || !this.queue.length) return;
    if (this.playback.item.live || this.queue[0].live) return; // nothing to fade against
    if (this.playback.mix) return; // one crossfade at a time
    this.advance(undefined, true);
  }

  /** Host / DJ: AutoMix length (seconds, one of MIX_OPTIONS). */
  setMix(memberId: string, sec: unknown): void {
    if (!this.canControl(memberId) || !(MIX_OPTIONS as readonly number[]).includes(sec as number)) return;
    if (this.mixSec === sec) return;
    this.mixSec = sec as number;
    this.emit('mix:update', this.mixSec);
    const who = this.members.get(memberId)?.name ?? '';
    this.system(this.mixSec ? `${who} bật AutoMix ${this.mixSec}s` : `${who} tắt AutoMix`);
    this.scheduleEnd();
  }

  hostSkip(memberId: string): void {
    if (!this.canControl(memberId) || !this.playback.item) return;
    this.advance(memberId === this.djId && memberId !== this.hostId ? `DJ đã chuyển bài` : `Chủ phòng đã chuyển bài`);
  }

  /** Host / DJ: play this one next. */
  promote(memberId: string, itemId: string): void {
    if (!this.canControl(memberId)) return;
    const idx = this.queue.findIndex((q) => q.id === itemId);
    if (idx <= 0) return;
    const [item] = this.queue.splice(idx, 1);
    this.queue.unshift(item);
    this.queueChanged();
    this.scheduleEnd();
  }

  pause(memberId: string): void {
    if (!this.canControl(memberId) || !this.playback.item || this.playback.pausedAt !== null) return;
    if (this.playback.item.live) return; // a stream does not wait
    this.playback = { ...this.playback, pausedAt: this.position(), mix: null, beatMix: undefined };
    this.clearMixTimer();
    this.clearEndTimer();
    this.emit('playback:update', this.playback);
  }

  resume(memberId: string): void {
    if (!this.canControl(memberId) || !this.playback.item || this.playback.pausedAt === null) return;
    // Small lead-in so every client can seek before the clock reaches them.
    const startedAt = this.now() + 400 - this.playback.pausedAt * 1000;
    this.playback = { ...this.playback, startedAt, pausedAt: null, mix: null };
    this.scheduleEnd();
    this.emit('playback:update', this.playback);
  }

  seek(memberId: string, sec: number): void {
    if (!this.canControl(memberId) || !this.playback.item || !Number.isFinite(sec)) return;
    if (this.playback.item.live) return;
    const max = this.playback.duration ?? LIMITS.maxDurationSec;
    const target = clamp(sec, 0, Math.max(0, max - 1));
    if (this.playback.pausedAt !== null) {
      this.playback = { ...this.playback, pausedAt: target };
    } else {
      this.playback = { ...this.playback, startedAt: this.now() + 300 - target * 1000, mix: null, beatMix: undefined };
      this.clearMixTimer();
      this.scheduleEnd();
    }
    this.emit('playback:update', this.playback);
  }

  report(memberId: string, itemId: string, duration?: number, error?: string): void {
    if (!this.members.has(memberId)) return;
    const item = this.playback.item;
    if (!item || item.id !== itemId) return;
    if (error === 'upload:load' && item.audio) {
      // Older clients depend on a server fallback. One listener cannot interrupt a group.
      this.streamFailures.add(memberId);
      if (this.streamFailures.size >= votesNeeded(this.viewerCount())) this.dropLinkAudio();
      return;
    }
    if (error && FATAL_MEDIA_ERRORS.has(error)) {
      this.failed.add(memberId);
      this.checkFailures();
      return;
    }
    if (
      duration !== undefined &&
      !item.live && // a stream's "duration" is just how long it has been on air
      this.playback.duration === null &&
      Number.isFinite(duration) &&
      duration > 0 &&
      duration <= LIMITS.maxDurationSec
    ) {
      this.playback = { ...this.playback, duration };
      this.emit('playback:update', this.playback);
      this.scheduleEnd();
    }
  }

  votes(): Votes {
    return { count: this.voters.size, needed: votesNeeded(this.viewerCount()), voters: [...this.voters] };
  }

  private viewerCount(): number {
    let viewers = this.members.size;
    for (const sofa of this.sofas.values()) viewers -= sofa.members.size;
    return viewers;
  }

  dispose(): void {
    this.disposed = true;
    this.pool.dispose();
    this.cards.dispose();
    for (const sofa of this.sofas.values()) sofa.dispose();
    this.sofas.clear();
    this.pendingSofaUpdates.clear();
    for (const { timer } of this.cheers.values()) clearTimeout(timer);
    this.cheers.clear();
    this.clearEndTimer();
    this.clearMixTimer();
    if (this.liveTimer) clearInterval(this.liveTimer);
    this.liveTimer = null;
    if (this.kickTimer) clearTimeout(this.kickTimer);
    for (const t of this.koTimers) clearTimeout(t);
    this.koTimers.clear();
  }

  // ---------- internals ----------

  private queueChanged(): void {
    this.emit('queue:update', this.queue);
    this.prepareLinkAudio();
  }

  /**
   * AutoMix for links: fetch analysis (and a direct audio stream) for the playing track and the
   * next few. A track whose audio is ready before it starts plays from that stream; the one
   * already playing keeps its embed and only lends its analysis to the transition.
   */
  private prepareLinkAudio(): void {
    const provider = this.hooks.linkAudio;
    if (!provider || this.disposed) return;
    const wanted = [this.playback.item, ...this.queue.slice(0, LINK_AUDIO_LOOKAHEAD)];
    for (const item of wanted) {
      if (!item || this.audioRequested.has(item) || !linkSource(item)) continue;
      this.audioRequested.add(item);
      const cached = provider.cached(item);
      if (cached) this.audioAnalyses.set(item, cached);
      const inUse = () =>
        !this.disposed &&
        (this.queue.includes(item) || this.playback.item === item || this.playback.mix?.item === item);
      void provider.request(item, inUse).then((track) => {
        if (!track || this.disposed) return;
        this.audioAnalyses.set(item, track.analysis);
        const idx = this.queue.indexOf(item);
        if (idx >= 0 && track.url) {
          item.audio = track.url;
          this.emit('queue:update', this.queue);
        }
        if (idx === 0 || (this.playback.item === item && !cached)) this.replanMix();
      });
    }
  }

  /** New analysis arrived: plan the coming transition again, unless it is about to start. */
  private replanMix(): void {
    const { item, duration, pausedAt } = this.playback;
    if (!item || duration === null || pausedAt !== null || this.mixSec <= 0) return;
    const latest = Math.min(duration, this.audioAnalyses.get(item)?.outroStart ?? duration) - this.mixSec - 8;
    if (playbackTimeAt(this.playback, latest) > this.now()) this.scheduleEnd();
  }

  /** The direct stream failed: continue on the embed at the same spot, for everyone. */
  private dropLinkAudio(): void {
    const item = this.playback.item;
    if (!item?.audio) return;
    const { audio: _drop, ...plain } = item;
    const position = this.position();
    this.playback = {
      ...this.playback,
      item: plain,
      beatMix: undefined,
      startedAt: this.playback.pausedAt === null ? this.now() + 300 - position * 1000 : this.playback.startedAt,
    };
    const analysis = this.audioAnalyses.get(item);
    if (analysis) this.audioAnalyses.set(plain, analysis);
    this.audioRequested.add(plain);
    this.emit('playback:update', this.playback);
    this.scheduleEnd();
  }

  private scheduleEnd(): void {
    this.clearEndTimer();
    const { duration, pausedAt, item } = this.playback;
    if (!item || duration === null || pausedAt !== null) return;
    // AutoMix: announce the next track so its crossfade ends exactly when this one does.
    // Short tracks (< 2 fades + 15s) and an empty queue just play out.
    // A livestream up next starts on a hard cut at the end instead.
    const next = this.queue[0];
    if (this.mixSec > 0 && next && !next.live && duration >= this.mixSec * 2 + 15) {
      const earliest = playbackPosition(this.playback, this.now() + MIX_LEAD_MS + 100);
      // Tempo-stretching needs both tracks on the direct-audio deck; embeds cannot change speed.
      const direct = (q: QueueItem) => q.source === 'upload' || !!q.audio;
      const beat = planTransition(this.audioAnalyses.get(item), this.audioAnalyses.get(next), {
        earliest, fadeSec: this.mixSec, duration, canBeatMatch: direct(item) && direct(next),
      });
      const mixDelay = playbackTimeAt(this.playback, beat?.exit ?? duration - this.mixSec) - MIX_LEAD_MS - this.now();
      if (mixDelay > 0) {
        this.endTimer = setTimeout(() => {
          this.endTimer = null;
          // The queue changed since (a stream moved up): play this track out instead.
          if (this.queue[0]?.live) this.scheduleEnd();
          else this.advance(undefined, true, beat);
        }, mixDelay);
        return;
      }
    }
    const delay = Math.max(0, playbackTimeAt(this.playback, duration) + 1000 - this.now());
    this.endTimer = setTimeout(() => {
      this.endTimer = null;
      this.advance();
    }, delay);
  }

  private clearMixTimer(): void {
    if (this.mixClearTimer) clearTimeout(this.mixClearTimer);
    this.mixClearTimer = null;
  }

  private clearEndTimer(): void {
    if (this.endTimer) clearTimeout(this.endTimer);
    this.endTimer = null;
  }

  private checkFailures(): void {
    const item = this.playback.item;
    if (!item || this.failed.size === 0) return;
    if (this.failed.size >= votesNeeded(this.viewerCount())) {
      this.advance(`“${item.title}” không phát được trên máy của đa số (bị chặn nhúng hoặc đã bị xoá) — đã bỏ qua`);
    }
  }

  private checkVotes(): void {
    if (!this.playback.item || this.voters.size === 0) return;
    if (this.voters.size >= votesNeeded(this.viewerCount())) {
      this.advance(`Cả phòng đã vote bỏ qua “${this.playback.item.title}”`);
    }
  }

  private emitMembers(): void {
    this.emit('members:update', [...this.members.values()], this.hostId);
  }

  private emitVotes(): void {
    this.emit('votes:update', this.votes());
  }
}

/** Strictly more than half of the people online. */
export function votesNeeded(online: number): number {
  return Math.floor(Math.max(1, online) / 2) + 1;
}

export function sanitizeText(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f​-‏‪-‮]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function sanitizeName(raw: unknown): string {
  return sanitizeText(raw, LIMITS.nameMax) || 'Khách';
}

function sanitizeLook(raw: unknown): AvatarLook {
  return normalizeLook(raw);
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
