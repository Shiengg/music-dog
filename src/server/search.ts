import { Innertube, Log } from 'youtubei.js';
import { LIMITS, type SearchHit } from '../shared/protocol';

// YouTube search through its internal web API (youtubei.js): no API key, no daily quota.
// Unofficial, so every failure turns into a friendly error and pasting a link still works.

const TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 30 * 60_000;
const CACHE_MAX = 300;
const MAX_HITS = 15;

export type SearchResult = { ok: true; data: SearchHit[] } | { ok: false; error: string };

// The parser warns on every unknown text run, which floods the server log; keep real errors only.
Log.setLevel(Log.Level.ERROR);

type Session = Awaited<ReturnType<typeof Innertube.create>>;
let session: Promise<Session> | null = null;
const cache = new Map<string, { at: number; hits: SearchHit[] }>();
const inflight = new Map<string, Promise<SearchResult>>();

function getSession(): Promise<Session> {
  session ??= Innertube.create({ retrieve_player: false, lang: 'vi', location: 'VN' }).catch((err: unknown) => {
    session = null; // try again on the next search
    throw err;
  });
  return session;
}

export function normalizeQuery(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, LIMITS.searchMax) : '';
}

export async function searchYouTube(raw: unknown): Promise<SearchResult> {
  const query = normalizeQuery(raw);
  if (query.length < 2) return { ok: false, error: 'Gõ ít nhất 2 ký tự nhé' };
  const key = query.toLowerCase();

  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { ok: true, data: hit.hits };

  // Several people typing the same thing at once share one request.
  let pending = inflight.get(key);
  if (!pending) {
    pending = run(query, key).finally(() => inflight.delete(key));
    inflight.set(key, pending);
  }
  return pending;
}

async function run(query: string, key: string): Promise<SearchResult> {
  try {
    const yt = await withTimeout(getSession());
    const res = await withTimeout(yt.search(query, { type: 'video' }));
    const hits = toHits(res.videos as unknown[]);
    cache.set(key, { at: Date.now(), hits });
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
    return { ok: true, data: hits };
  } catch (err) {
    console.warn('[search] failed:', err instanceof Error ? err.message : err);
    session = null; // a stale session is the usual cause; rebuild it next time
    return { ok: false, error: 'Tìm bài đang lỗi, thử lại sau hoặc dán link nhé' };
  }
}

/** Keep finished videos that fit the queue's length limit, and streams that are live now. Exported for tests. */
export function toHits(nodes: unknown[]): SearchHit[] {
  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  for (const node of nodes) {
    const v = node as {
      type?: string;
      video_id?: unknown;
      title?: unknown;
      author?: { name?: unknown };
      duration?: { seconds?: unknown };
      is_live?: boolean;
      is_upcoming?: boolean;
    };
    if (v.type !== 'Video' || v.is_upcoming) continue;
    const id = typeof v.video_id === 'string' ? v.video_id : '';
    if (!/^[A-Za-z0-9_-]{11}$/.test(id) || seen.has(id)) continue;
    const live = v.is_live === true;
    const duration = live ? 0 : Number(v.duration?.seconds) || 0;
    if (!live && (duration <= 0 || duration > LIMITS.maxDurationSec)) continue;
    seen.add(id);
    hits.push({
      mediaId: id,
      title: text(v.title).slice(0, 200) || 'Video YouTube',
      author: text(v.author?.name).slice(0, 100),
      duration,
      ...(live ? { live: true } : {}),
    });
    if (hits.length >= MAX_HITS) break;
  }
  return hits;
}

// ---------- livestreams ----------

export type LiveStatus = { live: boolean; upcoming: boolean };

/**
 * Is this video a stream that is on air right now (or one that has not started yet)?
 * Null when YouTube could not be asked: callers treat the link as a normal video.
 */
export async function probeLive(videoId: string): Promise<LiveStatus | null> {
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return null;
  try {
    const yt = await withTimeout(getSession());
    const info = await withTimeout(yt.getBasicInfo(videoId));
    const b = info.basic_info;
    return { live: b.is_live === true, upcoming: b.is_upcoming === true };
  } catch (err) {
    console.warn('[live] check failed:', err instanceof Error ? err.message : err);
    return null;
  }
}

// ---------- playlists ----------

export type PlaylistTrack = { mediaId: string; title: string; author: string };
export type PlaylistResult =
  | { ok: true; title: string; tracks: PlaylistTrack[]; more: boolean }
  | { ok: false; error: string };

/** Pages of a playlist to read at most (YouTube sends ~100 items per page). */
const PLAYLIST_PAGES = 3;
const playlistCache = new Map<string, { at: number; result: Extract<PlaylistResult, { ok: true }> }>();

/**
 * The first `max` playable videos of a public playlist. `more` is true when the playlist had
 * more than that. Cached like searches, so a room pasting the same list twice costs one fetch.
 */
export async function fetchPlaylist(listId: string, max = LIMITS.playlistMax): Promise<PlaylistResult> {
  const hit = playlistCache.get(listId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.result;
  try {
    const yt = await withTimeout(getSession());
    let page = await withTimeout(yt.getPlaylist(listId));
    const title = text(page.info.title).slice(0, 200) || 'Playlist';
    const tracks: PlaylistTrack[] = [];
    const seen = new Set<string>();
    let more = false;
    for (let n = 1; ; n++) {
      for (const t of toPlaylistTracks(page.items as unknown[])) {
        if (seen.has(t.mediaId)) continue;
        seen.add(t.mediaId);
        if (tracks.length === max) {
          more = true;
          break;
        }
        tracks.push(t);
      }
      if (more || !page.has_continuation) break;
      if (tracks.length === max || n >= PLAYLIST_PAGES) {
        more = true; // there is another page we did not read
        break;
      }
      page = await withTimeout(page.getContinuation());
    }
    if (!tracks.length) return { ok: false, error: 'Playlist trống hoặc không có bài nào phát được' };
    const result = { ok: true as const, title, tracks, more };
    playlistCache.set(listId, { at: Date.now(), result });
    while (playlistCache.size > CACHE_MAX) playlistCache.delete(playlistCache.keys().next().value as string);
    return result;
  } catch (err) {
    console.warn('[playlist] failed:', err instanceof Error ? err.message : err);
    session = null;
    return { ok: false, error: 'Không mở được playlist (riêng tư, đã xoá, hoặc YouTube đang lỗi)' };
  }
}

/**
 * Playable videos from playlist items. YouTube currently sends `LockupView` nodes; older layouts
 * send `PlaylistVideo`. Both are read here. Exported for tests.
 */
export function toPlaylistTracks(nodes: unknown[]): PlaylistTrack[] {
  const out: PlaylistTrack[] = [];
  for (const node of nodes) {
    const v = node as {
      type?: string;
      // PlaylistVideo
      id?: unknown;
      title?: unknown;
      author?: { name?: unknown };
      is_playable?: boolean;
      is_live?: boolean;
      is_upcoming?: boolean;
      // LockupView
      content_id?: unknown;
      content_type?: unknown;
      metadata?: { title?: unknown; metadata?: { metadata_rows?: { metadata_parts?: { text?: unknown }[] }[] } };
      // both
      duration?: { seconds?: unknown };
    };
    let id = '';
    let title = '';
    let author = '';
    if (v.type === 'PlaylistVideo') {
      if (v.is_playable === false || v.is_live || v.is_upcoming) continue;
      id = typeof v.id === 'string' ? v.id : '';
      title = text(v.title);
      author = text(v.author?.name);
    } else if (v.type === 'LockupView') {
      if (v.content_type !== 'VIDEO') continue;
      id = typeof v.content_id === 'string' ? v.content_id : '';
      title = text(v.metadata?.title);
      author = text(v.metadata?.metadata?.metadata_rows?.[0]?.metadata_parts?.[0]?.text);
    } else continue;
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) continue;
    const duration = Number(v.duration?.seconds) || 0;
    // 0 = unknown (deleted/private entries have no length): skip those, and anything too long.
    if (duration <= 0 || duration > LIMITS.maxDurationSec) continue;
    out.push({ mediaId: id, title: title.slice(0, 200) || 'Video YouTube', author: author.slice(0, 100) });
  }
  return out;
}

function text(v: unknown): string {
  if (v == null) return '';
  return String(typeof v === 'object' && 'text' in v ? (v as { text: unknown }).text ?? '' : v).trim();
}

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}
