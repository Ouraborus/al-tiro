import { describe, expect, it } from 'vitest';
import { InMemoryLandingMedia } from '../../../src/adapters/media/in-memory-landing-media.js';

/**
 * #362: the fake `LandingMedia` (AGENTS.md §2.4). It is what the API answers with when
 * `MEDIA_PATH` is unset, and the double the route tests drive.
 */
describe('InMemoryLandingMedia (#362)', () => {
  it('returns the fixed list it was constructed with (the no-MEDIA_PATH deployment)', async () => {
    const fixed = [
      {
        title: 'Al Tiro en 90 segundos',
        src: '/media/landing/al-tiro.mp4',
        poster: '/media/landing/al-tiro.jpg',
        captions: null,
      },
    ];
    await expect(new InMemoryLandingMedia(fixed).listVideos()).resolves.toEqual(fixed);
  });

  it('is empty by default, so an API with no media answers []', async () => {
    await expect(new InMemoryLandingMedia().listVideos()).resolves.toEqual([]);
  });
});
