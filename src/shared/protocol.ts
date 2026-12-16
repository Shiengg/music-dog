import type { CardTableView, TableAction } from './cardTable';
import type { PoolAction, PoolState } from './pool';

// Shared wire protocol between the lounge client and server.

export type MediaSource = 'youtube' | 'soundcloud' | 'upload';
export const MAX_AUDIO_UPLOAD_BYTES = 20 * 1024 * 1024;

export const AVATAR_COLORS = [
  '#ff6b9d',
  '#ffb347',
  '#ffe66d',
  '#5ee6a8',
  '#4ecdc4',
  '#6c8cff',
  '#b388ff',
  '#f5f0e8',
  '#5c3a28', // dark skin (appended so existing colour indices stay valid)
] as const;

export const AVATAR_COLOR_NAMES = ['Hồng', 'Cam', 'Vàng', 'Xanh lá', 'Xanh ngọc', 'Xanh dương', 'Tím', 'Trắng kem', 'Da đen'];

/** Avatar colour lifted enough to read as text/border on the dark UI. */
export function readableColor(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  if (lum >= 0.35) return hex;
  const k = 0.5; // mix toward warm white
  const out = rgb.map((c, i) => Math.round(c + ([255, 236, 220][i] - c) * k));
  return `#${out.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

// Accessory slots. Append new ids at the end; 'none' must stay first.
export const AVATAR_HATS = [
  'none',
  'beanie',
  'cap',
  'headphones',
  'crown',
  'bucket',
  'cowboy',
  'tophat',
  'party',
  'santa',
  'halo',
  'flowers',
  'horns',
  'bow',
] as const;
export const AVATAR_FACES = ['none', 'sunglasses', 'round', 'hearts', 'stars', 'goggles', 'mustache'] as const;
export const AVATAR_NECKS = ['none', 'scarf', 'chain', 'bowtie', 'tie', 'bandana', 'lei'] as const;
export const AVATAR_BACKS = ['none', 'backpack', 'wings', 'cape', 'guitar', 'jetpack', 'balloon'] as const;
export type AvatarHat = (typeof AVATAR_HATS)[number];
export type AvatarFace = (typeof AVATAR_FACES)[number];
export type AvatarNeck = (typeof AVATAR_NECKS)[number];
export type AvatarBack = (typeof AVATAR_BACKS)[number];
export const ACCESSORY_SLOTS = {
  hat: AVATAR_HATS,
  face: AVATAR_FACES,
  neck: AVATAR_NECKS,
  back: AVATAR_BACKS,
} as const;
export type AccessorySlot = keyof typeof ACCESSORY_SLOTS;

/** GTA-style emotes. Looping ones run until the character moves; the rest play once. */
export const EMOTES = [
  { id: 'dance', label: 'Nhảy lắc lư', icon: '💃', loop: true, duration: 0 },
  { id: 'hiphop', label: 'Xoay hip-hop', icon: '🌀', loop: true, duration: 0 },
  { id: 'breakdance', label: 'Breakdance', icon: '🤸', loop: true, duration: 0 },
  { id: 'robot', label: 'Robot', icon: '🤖', loop: true, duration: 0 },
  { id: 'rave', label: 'Quẩy', icon: '🙌', loop: true, duration: 0 },
  { id: 'wave', label: 'Vẫy tay', icon: '👋', loop: false, duration: 2.2 },
  { id: 'clap', label: 'Vỗ tay', icon: '👏', loop: false, duration: 2.4 },
  { id: 'jump', label: 'Nhảy cẫng', icon: '⬆️', loop: false, duration: 0.8 },
] as const;
/** Poses triggered by the world (E near a sofa), not shown in the F7 wheel. */
export const POSES = [
  { id: 'sit', label: 'Ngồi', icon: '🛋️', loop: true, duration: 0 },
  { id: 'dj', label: 'DJ', icon: '🎧', loop: true, duration: 0 },
] as const;
export const ALL_EMOTES = [...EMOTES, ...POSES] as const;
export type EmoteId = (typeof ALL_EMOTES)[number]['id'];
export type EmoteState = { id: EmoteId; at: number } | null;
export const EMOTE_IDS = new Set<string>(ALL_EMOTES.map((e) => e.id));

export type AvatarLook = {
  color: number; // index into AVATAR_COLORS
  hat: AvatarHat;
  face: AvatarFace;
  neck: AvatarNeck;
  back: AvatarBack;
};

/** Fill in / clamp a look from untrusted or older (pre-accessory) data. */
export function normalizeLook(raw: unknown): AvatarLook {
  const look = (raw ?? {}) as Partial<Record<keyof AvatarLook, unknown>>;
  const color =
    typeof look.color === 'number' && Number.isInteger(look.color) && look.color >= 0 && look.color < AVATAR_COLORS.length
      ? look.color
      : 0;
  const pick = <T extends readonly string[]>(list: T, v: unknown): T[number] =>
    (list as readonly unknown[]).includes(v) ? (v as T[number]) : list[0];
  return {
    color,
    hat: pick(AVATAR_HATS, look.hat),
    face: pick(AVATAR_FACES, look.face),
    neck: pick(AVATAR_NECKS, look.neck),
    back: pick(AVATAR_BACKS, look.back),
  };
}

export const LIMITS = {
  nameMax: 20,
  chatMax: 200,
  chatHistory: 50,
  queueMax: 100,
  /** Tracks one person may have waiting: one pasted playlist's worth. */
  queuePerUser: 15,
  /** Most tracks one pasted YouTube playlist adds. */
  playlistMax: 15,
  maxDurationSec: 3 * 60 * 60,
  /** Longest search text, in characters. */
  searchMax: 100,
  /** How often a walking client sends its position. */
  positionHz: 10,
  /** How often the server forwards fresh positions: faster than positionHz so a sample waits ≤ 50 ms. */
  broadcastHz: 20,
  emptyRoomTtlMs: 10 * 60 * 1000,
  trackLeadInMs: 1500,
} as const;

/** Interior of the lounge (inside faces of the walls). */
export const ROOM = { minX: -32, maxX: 32, minZ: -24, maxZ: 26, height: 24 } as const;
export const WATCH_SIDES = ['left', 'right'] as const;
export type WatchSide = (typeof WATCH_SIDES)[number];
export const WATCH_SOFAS = {
  left: { x: -27, z: ROOM.minZ + 6.1, label: 'TV bên trái' },
  right: { x: 27, z: ROOM.minZ + 6.1, label: 'TV bên phải' },
} as const;
export function watchSideAt(x: number, z: number): WatchSide | null {
  return WATCH_SIDES.find((side) => {
    const sofa = WATCH_SOFAS[side];
    return Math.abs(x - sofa.x) <= 1.8 && Math.abs(z - sofa.z) <= 0.55;
  }) ?? null;
}
/** Raised stage across the back wall. People get on it with E (see the client game). */
export const STAGE = { minX: -22, maxX: 22, minZ: -24, maxZ: -15, height: 1.3 } as const;
/** Anywhere an avatar may stand, stage included (world units). Shared so the server can clamp. */
export const ROOM_BOUNDS = { minX: ROOM.minX + 0.6, maxX: ROOM.maxX - 0.6, minZ: ROOM.minZ + 0.6, maxZ: ROOM.maxZ - 0.6 } as const;
export function onStage(x: number, z: number): boolean {
  return x > STAGE.minX && x < STAGE.maxX && z > STAGE.minZ && z < STAGE.maxZ;
}
/** Boxing ring (square, raised). Punches inside it deal damage; outside they only shove. */
export const RING = { x: -18, z: 3, half: 3.6, height: 0.5 } as const;
/** The bar along the right wall: stand (or sit on a stool) in front of the counter to order. */
export const BAR = { counterX: ROOM.maxX - 3.1, centerZ: -4.1, reach: 6.2, minZ: -8.6, maxZ: 0.3 } as const;
export function atBar(x: number, z: number): boolean {
  return x > BAR.counterX - BAR.reach && z > BAR.minZ && z < BAR.maxZ;
}

export const BAR_STOOLS = {
  x: BAR.counterX - 2.45,
  z: Array.from({ length: 6 }, (_, i) => -7.4 + i * 1.3),
} as const;

export function atBarStool(x: number, z: number): boolean {
  return Math.abs(x - BAR_STOOLS.x) <= 0.3 && BAR_STOOLS.z.some((seatZ) => Math.abs(z - seatZ) <= 0.3);
}

export const DRINKS = ['beer', 'milktea', 'coffee', 'soda'] as const;
export type DrinkId = (typeof DRINKS)[number];
export const DRINK_LABELS: Record<DrinkId, string> = {
  beer: '🍺 Bia',
  milktea: '🧋 Trà sữa',
  coffee: '☕ Cà phê muối',
  soda: '🥤 Nước ngọt',
};

/** "1, 2, 3, dô!": everyone holding a drink near the caller who joins before the count ends. */
export const CHEERS = { radius: 4.5, countdownMs: 3000 } as const;
export type Cheers = {
  id: string;
  byName: string;
  x: number;
  z: number;
  at: number;
  members: string[];
  bartender?: true;
};

export const REACTIONS = ['🔥', '❤️', '😂', '👏', '😮', '🎉'] as const;
export type Reaction = (typeof REACTIONS)[number];

/** Who may walk in: anyone, people with the password, or whoever the host lets in. */
export const ACCESS_MODES = ['open', 'password', 'approve'] as const;
export type AccessMode = (typeof ACCESS_MODES)[number];
export type AccessRequest = { id: string; name: string; at: number };

export function onRing(x: number, z: number): boolean {
  return Math.abs(x - RING.x) < RING.half && Math.abs(z - RING.z) < RING.half;
}
/** Where the DJ stands, behind the booth on the stage (facing the crowd). */
export const DJ_SPOT = { x: 0, z: -20.95 } as const;
export const FIGHT = {
  range: 1.55,
  /** min cos of the angle between the punch direction and the victim. */
  cone: 0.3,
  cooldownMs: 420,
  hpMax: 100,
  dmgMin: 9,
  dmgMax: 16,
  koMs: 4000,
} as const;
/** Space: a jump in place (or while walking). Shown to everyone; it changes nothing on the server. */
export const JUMP = { cooldownMs: 550 } as const;
export const DJ_FX = ['airhorn', 'strobe', 'confetti', 'smoke', 'colors'] as const;
export type DjFx = (typeof DJ_FX)[number];
export const KICK_VOTE_MS = 30_000;
/** Strictly more than half of the people who get a say. */
export function majority(voters: number): number {
  return Math.floor(Math.max(1, voters) / 2) + 1;
}

export type KickVote = {
  targetId: string;
  targetName: string;
  byName: string;
  yes: string[];
  needed: number;
  endsAt: number;
};

export type Hit = {
  attackerId: string;
  victimId: string;
  dirX: number;
  dirZ: number;
  /** 0 outside the ring (a shove). */
  damage: number;
  hp: number;
  ko: boolean;
};

export type IceServer = { urls: string | string[]; username?: string; credential?: string };

export type Member = {
  id: string;
  name: string;
  look: AvatarLook;
  x: number;
  z: number;
  joinedAt: number;
  emote: EmoteState;
  mic: boolean;
  hp: number;
  drink: DrinkId | null;
};

export type QueueItem = {
  id: string;
  source: MediaSource;
  mediaId: string; // YouTube video ID, SoundCloud track URL, or private audio asset ID
  url: string;
  title: string;
  author: string;
  thumbnail: string | null;
  addedBy: string; // member id
  addedByName: string;
  /** Set on tracks that came in together from one pasted playlist, so they can be dropped together. */
  batch?: { id: string; title: string };
  /**
   * A YouTube livestream. Everyone watches at the live edge instead of a shared clock (a few seconds
   * apart), it cannot be paused or seeked, and it plays until skipped or the stream ends.
   */
  live?: boolean;
  /**
   * AutoMix: the server prepared this link's audio as a direct stream (same-origin URL). Clients
   * play the sound from it (beat-matchable, sample-accurate fades) and keep a YouTube video muted
   * on the stage screen.
   */
  audio?: string;
};

export type Playback = {
  item: QueueItem | null;
  /** Server epoch ms at which the track is at 0s. */
  startedAt: number;
  /** Seconds into the track when paused, or null while playing. */
  pausedAt: number | null;
  duration: number | null;
  /**
   * Incoming audio starts at a cue and plays at `rate` until the overlap ends (`seconds`), then
   * glides linearly back to 1 over `ramp` seconds. `swap` (seconds into the overlap) is where a
   * beat-matched mix hands the bassline from the outgoing track to this one.
   */
  beatMix?: { cue: number; rate: number; seconds: number; ramp?: number; swap?: number };
  /**
   * AutoMix: the previous track still fading out under this one. It keeps playing on its own clock
   * (`startedAt`); its volume ramps down from this track's `startedAt` over `fadeMs`.
   */
  mix?: { item: QueueItem; startedAt: number; fadeMs: number; beatMix?: Playback['beatMix'] } | null;
};

/** AutoMix crossfade lengths (seconds) the host/DJ can pick; 0 = off (hard cut). */
export const MIX_OPTIONS = [0, 5, 10, 15] as const;
export const MIX_DEFAULT = 10;
/** The next track is announced this long before its crossfade starts, so every client can load it. */
export const MIX_LEAD_MS = 4000;

export type ChatMessage = {
  id: string;
  kind: 'user' | 'system';
  memberId: string | null;
  name: string;
  text: string;
  at: number;
};

export type Votes = { count: number; needed: number; voters: string[] };
export type WatchPreview = { viewers: number; item: QueueItem | null };
export type WatchStatus = WatchPreview & { sides?: Record<WatchSide, WatchPreview> };
export type WatchTarget = WatchSide | boolean;
export type WatchMedia = {
  sofa: boolean;
  side?: WatchSide;
  controllerId: string | null;
  queue: QueueItem[];
  playback: Playback;
  votes: Votes;
  mixSec: number;
};

export type RoomSnapshot = {
  pool?: PoolState;
  roomId: string;
  selfId: string;
  hostId: string | null;
  members: Member[];
  queue: QueueItem[];
  playback: Playback;
  votes: Votes;
  watch?: WatchStatus;
  chat: ChatMessage[];
  serverTime: number;
  djId: string | null;
  kick: KickVote | null;
  mixSec: number;
  access: AccessMode;
  /** Present the host's pending "may I come in" requests. */
  requests: AccessRequest[];
  rejoinToken: string;
  cards?: CardTableView;
  iceServers?: IceServer[];
};

export type JoinRequest = {
  watch?: boolean;
  roomId: string;
  name: string;
  look: AvatarLook;
  /** For rooms locked with a password. */
  password?: string;
  /** From an earlier snapshot: lets you back in after a dropped connection without asking again. */
  token?: string;
  /** Open the room if it does not exist (new room, or rejoining right after a server restart).
   *  Without it, an unknown room code is refused with code 'closed'. */
  create?: boolean;
};

/** `code` on a refused join: 'password' (missing/wrong), 'pending' (waiting for the host), 'denied',
 *  'closed' (no such room: it emptied out and was cleared, or the server restarted). */
export type Ack<T = undefined> = { ok: true; data?: T } | { ok: false; error: string; code?: string };

/** One YouTube search result; the thumbnail is loaded straight from i.ytimg.com by the browser. */
export type SearchHit = { mediaId: string; title: string; author: string; duration: number; live?: boolean };

/** What a pasted playlist added. `cut`: why fewer than the whole playlist went in. */
export type PlaylistAdded = { added: number; title: string; cut: 'playlist' | 'yours' | 'full' | null };

export interface ClientToServerEvents {
  'cards:act': (action: TableAction, ack: (res: Ack) => void) => void;
  'pool:act': (action: PoolAction, ack: (res: Ack) => void) => void;
  'room:join': (req: JoinRequest, ack: (res: Ack<RoomSnapshot>) => void) => void;
  /** Is this room open right now? Lets an old link show "closed" before picking a character. */
  'room:check': (roomId: string, ack: (open: boolean) => void) => void;
  /** `t`: when we were there, as the sender's estimate of server time (lets others replay the walk evenly). */
  move: (pos: { x: number; z: number; t?: number }) => void;
  emote: (id: EmoteId | null) => void;
  'chat:send': (msg: { text: string }, ack: (res: Ack) => void) => void;
  /** A track link, or a YouTube playlist link (adds up to LIMITS.playlistMax tracks; `data` says how many). */
  'queue:add': (req: { url: string; sofa?: WatchTarget }, ack: (res: Ack<PlaylistAdded | undefined>) => void) => void;
  'upload:available': (ack: (enabled: boolean) => void) => void;
  'upload:prepare': (req: { name: string; sofa?: WatchTarget }, ack: (res: Ack<string>) => void) => void;
  'watch:leave': () => void;
  /** Search YouTube by name; add a hit with queue:add and its watch URL. */
  search: (req: { q: string }, ack: (res: Ack<SearchHit[]>) => void) => void;
  'queue:remove': (req: { itemId: string; sofa?: WatchTarget }) => void;
  /** Drop every waiting track of one pasted playlist (and skip its current track if allowed to). */
  'queue:removeBatch': (req: { batchId: string; sofa?: WatchTarget }) => void;
  'skip:vote': (sofa?: WatchTarget) => void;
  'host:skip': (sofa?: WatchTarget) => void;
  /** At the bar: order (or, anywhere, put down with null). */
  'drink:set': (drink: DrinkId | null) => void;
  /** Start a toast, or join the one nearby. */
  cheers: () => void;
  react: (emoji: Reaction) => void;
  /** Host only. */
  'access:set': (req: { mode: AccessMode; password?: string }, ack: (res: Ack) => void) => void;
  'access:decide': (req: { id: string; allow: boolean }) => void;
  /** Host/DJ: crossfade into the next track now. */
  'mix:now': (sofa?: WatchTarget) => void;
  /** Host/DJ: AutoMix length, one of MIX_OPTIONS. */
  'mix:set': (sec: number, sofa?: WatchTarget) => void;
  'host:pause': (sofa?: WatchTarget) => void;
  'host:resume': (sofa?: WatchTarget) => void;
  'host:seek': (req: { sec: number; sofa?: WatchTarget }) => void;
  'player:metrics': (metrics: import('./playbackMetrics').PlaybackMetrics) => void;
  'player:report': (req: { itemId: string; duration?: number; error?: string; sofa?: WatchTarget }) => void;
  'time:ping': (t0: number, ack: (res: { t0: number; serverTime: number }) => void) => void;
  mic: (on: boolean) => void;
  'rtc:signal': (msg: { to: string; data: unknown }) => void;
  /** dir: facing angle of the puncher (atan2(x, z)). */
  punch: (req: { dir: number }) => void;
  jump: () => void;
  'dj:claim': () => void;
  'dj:leave': () => void;
  'dj:fx': (fx: DjFx) => void;
  'queue:promote': (req: { itemId: string; sofa?: WatchTarget }) => void;
  'kick:start': (req: { targetId: string }, ack: (res: Ack) => void) => void;
  'kick:vote': (yes: boolean) => void;
}

export interface ServerToClientEvents {
  'cards:state': (state: CardTableView) => void;
  'pool:state': (state: PoolState) => void;
  'watch:media': (media: WatchMedia) => void;
  'watch:status': (status: WatchStatus) => void;
  'members:update': (members: Member[], hostId: string | null) => void;
  /** `t` per entry: when that member was there (server clock). `at`: server time of this broadcast. */
  positions: (positions: { id: string; x: number; z: number; t: number }[], at: number) => void;
  emote: (e: { memberId: string; emote: EmoteState }) => void;
  'chat:msg': (msg: ChatMessage) => void;
  'queue:update': (queue: QueueItem[]) => void;
  'playback:update': (playback: Playback) => void;
  'votes:update': (votes: Votes) => void;
  mic: (e: { memberId: string; on: boolean }) => void;
  'rtc:signal': (msg: { from: string; data: unknown }) => void;
  punch: (e: { memberId: string; dir: number }) => void;
  jump: (e: { memberId: string }) => void;
  hit: (hit: Hit) => void;
  hp: (e: { memberId: string; hp: number }) => void;
  'dj:update': (djId: string | null) => void;
  'mix:update': (sec: number) => void;
  'dj:fx': (e: { fx: DjFx; by: string }) => void;
  'kick:update': (vote: KickVote | null) => void;
  kicked: () => void;
  drink: (e: { memberId: string; drink: DrinkId | null; spilled?: boolean }) => void;
  'cheers:update': (c: Cheers) => void;
  'cheers:go': (c: Cheers) => void;
  react: (e: { memberId: string; emoji: Reaction }) => void;
  'access:update': (mode: AccessMode) => void;
  /** Sent to the host only. */
  'access:requests': (requests: AccessRequest[]) => void;
  /** Sent to someone waiting at the door. */
  'access:result': (res: { ok: boolean; error?: string }) => void;
}
