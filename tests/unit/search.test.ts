import { describe, expect, it } from 'vitest';
import { looksLikeLink } from '../../src/shared/media';
import { normalizeQuery, toHits } from '../../src/server/search';

const video = (over: Record<string, unknown> = {}) => ({
  type: 'Video',
  video_id: 'dQw4w9WgXcQ',
  title: { text: 'Never Gonna Give You Up' },
  author: { name: 'Rick Astley' },
  duration: { seconds: 213 },
  is_live: false,
  is_upcoming: false,
  ...over,
});

describe('looksLikeLink', () => {
  it.each([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'http://example.com/song',
    'youtu.be/dQw4w9WgXcQ',
    'soundcloud.com/artist/track',
    '  https://on.soundcloud.com/abc  ',
  ])('treats %s as a link', (v) => expect(looksLikeLink(v)).toBe(true));

  it.each(['nơi này có anh', 'Sơn Tùng', 'see tình', 'lofi chill 2024', 'mr.siro', 'AC/DC back in black'])(
    'treats %s as a search',
    (v) => expect(looksLikeLink(v)).toBe(false),
  );
});

describe('normalizeQuery', () => {
  it('trims, collapses spaces and caps the length', () => {
    expect(normalizeQuery('  nơi   này \n có anh ')).toBe('nơi này có anh');
    expect(normalizeQuery('a'.repeat(500))).toHaveLength(100);
    expect(normalizeQuery(42)).toBe('');
  });
});

describe('toHits', () => {
  it('maps plain videos', () => {
    expect(toHits([video()])).toEqual([
      { mediaId: 'dQw4w9WgXcQ', title: 'Never Gonna Give You Up', author: 'Rick Astley', duration: 213 },
    ]);
  });

  it('drops upcoming, non-video, duplicate, bad-id, zero-length and over-long results', () => {
    const hits = toHits([
      video(),
      video(), // duplicate
      video({ video_id: 'aaaaaaaaaa2', is_upcoming: true }),
      { type: 'Channel', video_id: 'aaaaaaaaaa3' },
      video({ video_id: 'bad id' }),
      video({ video_id: 'aaaaaaaaaa4', duration: { seconds: 0 } }),
      video({ video_id: 'aaaaaaaaaa5', duration: { seconds: 4 * 60 * 60 } }),
      video({ video_id: 'aaaaaaaaaa6', title: undefined, author: undefined }),
    ]);
    expect(hits.map((h) => h.mediaId)).toEqual(['dQw4w9WgXcQ', 'aaaaaaaaaa6']);
    expect(hits[1]).toMatchObject({ title: 'Video YouTube', author: '' });
  });

  it('keeps streams that are live now, flagged, with no length', () => {
    const hits = toHits([video({ video_id: 'aaaaaaaaaa1', is_live: true, duration: { seconds: 0 } })]);
    expect(hits).toEqual([
      { mediaId: 'aaaaaaaaaa1', title: 'Never Gonna Give You Up', author: 'Rick Astley', duration: 0, live: true },
    ]);
  });

  it('keeps at most 15', () => {
    const many = Array.from({ length: 30 }, (_, i) => video({ video_id: `vid${String(i).padStart(8, '0')}` }));
    expect(toHits(many)).toHaveLength(15);
  });
});
