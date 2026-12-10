import { describe, expect, it } from 'vitest';
import { parseMediaUrl } from '../../src/shared/media';

describe('parseMediaUrl', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://youtube.com/watch?v=dQw4w9WgXcQ&list=PL123&t=42', 'dQw4w9WgXcQ'],
    ['https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://music.youtube.com/watch?v=dQw4w9WgXcQ&si=abc', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?si=xyz', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['youtu.be/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
  ])('parses YouTube %s', (url, id) => {
    expect(parseMediaUrl(url)).toMatchObject({ source: 'youtube', mediaId: id });
  });

  it.each([
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/playlist?list=PL123',
    'https://www.youtube.com/@channel',
    'https://evil.com/watch?v=dQw4w9WgXcQ',
    'javascript:alert(1)',
    '',
  ])('rejects %s', (url) => {
    expect(parseMediaUrl(url)).toBeNull();
  });

  it('canonicalises SoundCloud tracks', () => {
    expect(parseMediaUrl('https://soundcloud.com/Artist-Name/My_Track-1?si=abc&utm_source=x')).toEqual({
      source: 'soundcloud',
      mediaId: 'https://soundcloud.com/artist-name/my_track-1',
      url: 'https://soundcloud.com/artist-name/my_track-1',
      short: false,
    });
  });

  it('flags SoundCloud short links for server-side resolution', () => {
    expect(parseMediaUrl('https://on.soundcloud.com/AbC123')).toMatchObject({ source: 'soundcloud', short: true });
  });

  it.each([
    'https://soundcloud.com/artist',
    'https://soundcloud.com/artist/sets/my-playlist',
    'https://soundcloud.com/discover/sets',
    'https://soundcloud.com/a/b/c',
  ])('rejects non-track SoundCloud %s', (url) => {
    expect(parseMediaUrl(url)).toBeNull();
  });
});
