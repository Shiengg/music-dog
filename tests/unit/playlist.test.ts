import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Room, type NewItem } from '../../src/server/Room';
import { toPlaylistTracks } from '../../src/server/search';
import { parseMediaUrl, parsePlaylistUrl } from '../../src/shared/media';
import { LIMITS } from '../../src/shared/protocol';

const LIST = 'PLParLRZNrkg1iU0iYjgMiIddXOxDaeqGx';

describe('parsePlaylistUrl', () => {
  it('accepts playlist pages on every YouTube host, with or without extra params', () => {
    for (const url of [
      `https://www.youtube.com/playlist?list=${LIST}`,
      `https://youtube.com/playlist?list=${LIST}&si=abc123`,
      `m.youtube.com/playlist?list=${LIST}`,
      `https://music.youtube.com/playlist?list=${LIST}`,
    ]) {
      expect(parsePlaylistUrl(url), url).toBe(LIST);
    }
  });

  it('leaves a watch link with list= as a single track', () => {
    const url = `https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=${LIST}`;
    expect(parsePlaylistUrl(url)).toBeNull();
    expect(parseMediaUrl(url)?.mediaId).toBe('dQw4w9WgXcQ');
  });

  it('rejects mixes, bad ids and other hosts', () => {
    expect(parsePlaylistUrl('https://www.youtube.com/playlist?list=RDdQw4w9WgXcQ')).toBeNull();
    expect(parsePlaylistUrl('https://www.youtube.com/playlist?list=bad id!')).toBeNull();
    expect(parsePlaylistUrl('https://www.youtube.com/playlist')).toBeNull();
    expect(parsePlaylistUrl(`https://example.com/playlist?list=${LIST}`)).toBeNull();
  });
});

describe('toPlaylistTracks', () => {
  const lockup = (id: string, seconds: number, over: Record<string, unknown> = {}) => ({
    type: 'LockupView',
    content_id: id,
    content_type: 'VIDEO',
    metadata: {
      title: { text: `Song ${id}` },
      metadata: { metadata_rows: [{ metadata_parts: [{ text: { text: 'Channel' } }] }] },
    },
    duration: { seconds },
    ...over,
  });

  it('reads the current LockupView layout and the older PlaylistVideo one', () => {
    expect(
      toPlaylistTracks([
        lockup('aaaaaaaaaa1', 200),
        {
          type: 'PlaylistVideo',
          id: 'aaaaaaaaaa2',
          title: { text: 'Old' },
          author: { name: 'Artist' },
          duration: { seconds: 180 },
          is_playable: true,
        },
      ]),
    ).toEqual([
      { mediaId: 'aaaaaaaaaa1', title: 'Song aaaaaaaaaa1', author: 'Channel' },
      { mediaId: 'aaaaaaaaaa2', title: 'Old', author: 'Artist' },
    ]);
  });

  it('skips deleted/private entries (no length), over-long videos, non-videos and unplayable items', () => {
    expect(
      toPlaylistTracks([
        lockup('aaaaaaaaaa1', 0),
        lockup('aaaaaaaaaa2', LIMITS.maxDurationSec + 1),
        lockup('aaaaaaaaaa3', 200, { content_type: 'PLAYLIST' }),
        lockup('bad', 200),
        { type: 'PlaylistVideo', id: 'aaaaaaaaaa4', duration: { seconds: 100 }, is_playable: false },
        { type: 'ReelItem', id: 'aaaaaaaaaa5' },
      ]),
    ).toEqual([]);
  });
});

describe('Room.addMany', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => vi.useRealTimers());

  const items = (n: number, from = 0): NewItem[] =>
    Array.from({ length: n }, (_, i) => ({
      source: 'youtube',
      mediaId: `vid${String(from + i).padStart(8, '0')}`,
      url: `https://www.youtube.com/watch?v=${from + i}`,
      title: `Song ${from + i}`,
      author: 'Artist',
      thumbnail: null,
    }));

  function setup() {
    const events: { event: string; args: unknown[] }[] = [];
    const room = new Room('r', (event, ...args) => events.push({ event, args }));
    room.join('a', 'An', { color: 0, hat: 'none' });
    room.join('b', 'Bình', { color: 1, hat: 'none' });
    return { room, events };
  }

  it('adds the whole list in order, starts playing, and posts one chat line', () => {
    const { room, events } = setup();
    events.length = 0;
    const res = room.addMany('a', items(5), 'Chill', false);
    expect(res).toEqual({ ok: true, data: { added: 5, title: 'Chill', cut: null } });
    expect(room.playback.item?.title).toBe('Song 0');
    expect(room.queue.map((q) => q.title)).toEqual(['Song 1', 'Song 2', 'Song 3', 'Song 4']);
    expect(events.filter((e) => e.event === 'queue:update')).toHaveLength(2); // add + advance
    const lines = events.filter((e) => e.event === 'chat:msg').map((e) => (e.args[0] as { text: string }).text);
    expect(lines.filter((t) => t.includes('playlist'))).toEqual(['An đã thêm 5 bài từ playlist “Chill”']);
  });

  it('says when the playlist itself was longer than the cap', () => {
    const { room } = setup();
    expect(room.addMany('a', items(LIMITS.playlistMax), 'Big', true)).toMatchObject({
      ok: true,
      data: { added: LIMITS.playlistMax, cut: 'playlist' },
    });
  });

  it('stops at the per-person limit', () => {
    const { room } = setup();
    room.addMany('a', items(LIMITS.queuePerUser - 2), 'One', false); // one starts playing
    const res = room.addMany('a', items(10, 100), 'Two', false);
    expect(res).toMatchObject({ ok: true, data: { added: 3, cut: 'yours' } });
    expect(room.addMany('a', items(1, 200), 'Three', false)).toMatchObject({ ok: false });
  });

  it('stops when the room queue is full: ten people pasting playlists still cap at queueMax', () => {
    const { room } = setup();
    const people = Array.from({ length: 9 }, (_, i) => `p${i}`);
    for (const id of people) room.join(id, id, { color: 0, hat: 'none' });
    let n = 0;
    for (const id of ['b', ...people]) room.addMany(id, items(LIMITS.playlistMax, (n += 100)), id, false);
    expect(room.queue.length).toBe(LIMITS.queueMax);
    expect(room.addMany('a', items(5, 9000), 'Late', false)).toEqual({ ok: false, error: 'Hàng đợi đã đầy' });
  });

  it('a partial fit says the room queue was the limit', () => {
    const { room } = setup();
    const people = Array.from({ length: 5 }, (_, i) => `p${i}`);
    for (const id of people) room.join(id, id, { color: 0, hat: 'none' });
    let n = 0;
    for (const id of ['b', ...people]) room.addMany(id, items(LIMITS.playlistMax, (n += 100)), id, false);
    const left = LIMITS.queueMax - room.queue.length;
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(LIMITS.playlistMax);
    expect(room.addMany('a', items(LIMITS.playlistMax, 9000), 'Last', false)).toMatchObject({
      ok: true,
      data: { added: left, cut: 'full' },
    });
  });

  describe('removeBatch', () => {
    const batchOf = (room: Room, title: string) => room.queue.find((q) => q.batch?.title === title)!.batch!.id;
    const lines = (events: { event: string; args: unknown[] }[]) =>
      events.filter((e) => e.event === 'chat:msg').map((e) => (e.args[0] as { text: string }).text);

    it('drops every waiting track of that playlist, keeps the rest, and says who did it', () => {
      const { room, events } = setup();
      room.addMany('a', items(3), 'Mine', false); // track 0 starts playing
      room.addMany('b', items(4, 100), 'Theirs', false);
      events.length = 0;
      room.removeBatch('a', batchOf(room, 'Theirs'));
      expect(room.queue.map((q) => q.title)).toEqual(['Song 1', 'Song 2']);
      expect(room.playback.item?.title).toBe('Song 0');
      expect(lines(events)).toEqual(['An đã bỏ playlist “Theirs” (4 bài, Bình chọn)']);
    });

    it('also skips the playing track when it is from that playlist and you may skip it', () => {
      const { room } = setup();
      room.addMany('a', items(3), 'Mine', false);
      room.add('b', items(1, 500)[0]);
      room.removeBatch('a', room.playback.item!.batch!.id);
      expect(room.playback.item?.title).toBe('Song 500');
      expect(room.queue).toEqual([]);
    });

    it('leaves someone else\'s playing track to the vote', () => {
      const { room } = setup();
      room.addMany('a', items(3), 'Mine', false); // a is host here, so use a third member
      room.join('c', 'Chi', { color: 2, hat: 'none' });
      room.removeBatch('c', room.playback.item!.batch!.id);
      expect(room.playback.item?.title).toBe('Song 0');
      expect(room.queue).toEqual([]);
    });

    it('ignores unknown ids and people outside the room', () => {
      const { room } = setup();
      room.addMany('a', items(3), 'Mine', false);
      room.removeBatch('a', 'nope');
      room.removeBatch('zz', room.queue[0].batch!.id);
      expect(room.queue).toHaveLength(2);
    });
  });
});
