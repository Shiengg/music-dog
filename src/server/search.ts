import { Innertube } from 'youtubei.js';
import { LIMITS, type SearchHit } from '../shared/protocol';

// YouTube search through its internal web API (youtubei.js): no API key, no daily quota.
// Unofficial, so every failure turns into a friendly error and pasting a link still works.

const TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 30 * 60_000;
const CACHE_MAX = 300;
const MAX_HITS = 15;

export type SearchResult = { ok: true; data: SearchHit[] } | { ok: false; error: string };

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

/** Keep plain, finished videos that fit the queue's length limit. Exported for tests. */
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
    if (v.type !== 'Video' || v.is_live || v.is_upcoming) continue;
    const id = typeof v.video_id === 'string' ? v.video_id : '';
    if (!/^[A-Za-z0-9_-]{11}$/.test(id) || seen.has(id)) continue;
    const duration = Number(v.duration?.seconds) || 0;
    if (duration <= 0 || duration > LIMITS.maxDurationSec) continue;
    seen.add(id);
    hits.push({
      mediaId: id,
      title: text(v.title).slice(0, 200) || 'Video YouTube',
      author: text(v.author?.name).slice(0, 100),
      duration,
    });
    if (hits.length >= MAX_HITS) break;
  }
  return hits;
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
