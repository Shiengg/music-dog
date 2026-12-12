import type { MediaSource } from './protocol';

export type ParsedMedia =
  | { source: 'youtube'; mediaId: string; url: string }
  | { source: 'soundcloud'; mediaId: string; url: string; short: boolean };

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const SC_HOSTS = new Set(['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com']);
const SC_RESERVED = new Set([
  'discover', 'search', 'stream', 'you', 'upload', 'charts', 'pages', 'settings', 'messages', 'notifications',
]);

/** Parse a pasted link into a playable media reference, or null if unsupported. */
export function parseMediaUrl(raw: string): ParsedMedia | null {
  const input = raw.trim();
  if (!input || input.length > 500) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();

  if (host === 'youtu.be') {
    return youtube(url.pathname.split('/')[1]);
  }
  if (YT_HOSTS.has(host)) {
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] === 'watch') return youtube(url.searchParams.get('v'));
    if (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live' || parts[0] === 'v') {
      return youtube(parts[1]);
    }
    return null;
  }

  if (host === 'on.soundcloud.com') {
    const code = url.pathname.split('/').filter(Boolean)[0];
    if (!code || !/^[A-Za-z0-9]+$/.test(code)) return null;
    const short = `https://on.soundcloud.com/${code}`;
    return { source: 'soundcloud', mediaId: short, url: short, short: true };
  }
  if (SC_HOSTS.has(host)) {
    const parts = url.pathname.split('/').filter(Boolean);
    // Only single tracks: /<user>/<track>. Sets (/user/sets/x) and profiles are not supported.
    if (parts.length !== 2 || parts[1] === 'sets' || SC_RESERVED.has(parts[0])) return null;
    if (!parts.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) return null;
    const canonical = `https://soundcloud.com/${parts[0].toLowerCase()}/${parts[1].toLowerCase()}`;
    return { source: 'soundcloud', mediaId: canonical, url: canonical, short: false };
  }
  return null;
}

const YT_LIST = /^[A-Za-z0-9_-]{12,64}$/;

/**
 * The list id of a YouTube playlist page link (youtube.com/playlist?list=…), or null.
 * A watch link that also carries `list=` stays a single track: that is how people share one song.
 * Auto-generated mixes (RD…) are endless and not supported.
 */
export function parsePlaylistUrl(raw: string): string | null {
  const input = raw.trim();
  if (!input || input.length > 500) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }
  if (!YT_HOSTS.has(url.hostname.toLowerCase())) return null;
  if (url.pathname.replace(/\/+$/, '') !== '/playlist') return null;
  const list = url.searchParams.get('list');
  if (!list || !YT_LIST.test(list) || list.startsWith('RD')) return null;
  return list;
}

function youtube(id: string | null | undefined): ParsedMedia | null {
  if (!id || !YT_ID.test(id)) return null;
  return { source: 'youtube', mediaId: id, url: `https://www.youtube.com/watch?v=${id}` };
}

export function sourceLabel(source: MediaSource): string {
  if (source === 'upload') return 'Tệp nhạc';
  return source === 'youtube' ? 'YouTube' : 'SoundCloud';
}

/** A pasted link (goes straight to the queue) rather than words to search for. */
export function looksLikeLink(text: string): boolean {
  const v = text.trim();
  return /^https?:\/\//i.test(v) || /^[\w-]+(\.[\w-]+)+\/\S*$/.test(v);
}
