import { parseMediaUrl } from '../shared/media';
import type { NewItem } from './Room';
import { probeLive, type LiveStatus } from './search';

const TIMEOUT_MS = 6000;

export type ResolveResult = { ok: true; item: NewItem } | { ok: false; error: string };

/** Validate a pasted link and fetch its title/author/thumbnail through the provider's oEmbed. */
export async function resolveMedia(
  rawUrl: string,
  checkLive: (videoId: string) => Promise<LiveStatus | null> = probeLive,
): Promise<ResolveResult> {
  let parsed = parseMediaUrl(rawUrl);
  if (!parsed) {
    return { ok: false, error: 'Link không hợp lệ. Hỗ trợ link bài hát YouTube hoặc SoundCloud.' };
  }

  if (parsed.source === 'soundcloud' && parsed.short) {
    const final = await followRedirect(parsed.url);
    const reparsed = final ? parseMediaUrl(final) : null;
    if (!reparsed || reparsed.source !== 'soundcloud' || reparsed.short) {
      return { ok: false, error: 'Không mở được link SoundCloud rút gọn (chỉ hỗ trợ từng bài, không hỗ trợ playlist).' };
    }
    parsed = reparsed;
  }

  if (parsed.source === 'youtube') {
    const [res, live] = await Promise.all([
      getJson(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(parsed.url)}`),
      checkLive(parsed.mediaId),
    ]);
    if (res.status === 401 || res.status === 403) {
      return { ok: false, error: 'Video này không cho phép phát nhúng ngoài YouTube.' };
    }
    if (!res.data) return { ok: false, error: 'Không tìm thấy video YouTube (riêng tư hoặc đã bị xoá?).' };
    if (live?.upcoming) return { ok: false, error: 'Buổi phát trực tiếp này chưa bắt đầu, lát nữa thêm lại nhé.' };
    return {
      ok: true,
      item: {
        source: 'youtube',
        mediaId: parsed.mediaId,
        url: parsed.url,
        title: str(res.data.title, 'Video YouTube'),
        author: str(res.data.author_name, ''),
        thumbnail: `https://i.ytimg.com/vi/${parsed.mediaId}/hqdefault.jpg`,
        ...(live?.live ? { live: true } : {}),
      },
    };
  }

  const res = await getJson(
    `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(parsed.url)}`,
  );
  if (!res.data) return { ok: false, error: 'Không tìm thấy bài SoundCloud (riêng tư hoặc đã bị xoá?).' };
  const author = str(res.data.author_name, '');
  let title = str(res.data.title, 'Bài SoundCloud');
  const suffix = ` by ${author}`;
  if (author && title.endsWith(suffix)) title = title.slice(0, -suffix.length);
  const thumb = str(res.data.thumbnail_url, '');
  return {
    ok: true,
    item: {
      source: 'soundcloud',
      mediaId: parsed.mediaId,
      url: parsed.url,
      title,
      author,
      thumbnail: thumb.startsWith('https://') ? thumb.replace('-t500x500', '-t300x300') : null,
    },
  };
}

async function getJson(url: string): Promise<{ status: number; data: Record<string, unknown> | null }> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } });
    if (!res.ok) return { status: res.status, data: null };
    const data = (await res.json()) as Record<string, unknown>;
    return { status: res.status, data };
  } catch {
    return { status: 0, data: null };
  }
}

async function followRedirect(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) });
    await res.body?.cancel();
    return res.url || null;
  } catch {
    return null;
  }
}

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : fallback;
}
