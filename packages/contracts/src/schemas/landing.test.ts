import { describe, expect, it } from 'vitest';
import { ENDPOINTS } from '../endpoints.js';
import {
  LandingVideoDto,
  LandingVideoManifest,
  LandingVideosResponse,
  landingVideoManifestEntrySchema,
} from './landing.js';

/**
 * #362: the landing videos live on the Render disk. `videos.json` is hand-edited in the Render
 * shell, so the manifest schema is the only thing standing between a typo and a path traversal:
 * every name is a bare filename with a fixed extension.
 */
describe('landing video manifest (#362)', () => {
  it('accepts the manifest shape documented in the issue', () => {
    const manifest = [
      {
        title: 'Al Tiro en 90 segundos',
        file: 'al-tiro.mp4',
        poster: 'al-tiro.jpg',
        captions: 'al-tiro.es.vtt',
      },
      // The optional fields are really optional: a silent clip needs no captions or poster.
      { title: 'Cómo pagar con CoDi', file: 'codi.webm' },
    ];
    const parsed = LandingVideoManifest.parse(manifest);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      title: 'Al Tiro en 90 segundos',
      file: 'al-tiro.mp4',
      poster: 'al-tiro.jpg',
      captions: 'al-tiro.es.vtt',
    });
    expect(parsed[1]).toEqual({ title: 'Cómo pagar con CoDi', file: 'codi.webm' });
  });

  it('requires a non-empty title', () => {
    expect(landingVideoManifestEntrySchema.safeParse({ file: 'al-tiro.mp4' }).success).toBe(false);
    expect(landingVideoManifestEntrySchema.safeParse({ title: '', file: 'al-tiro.mp4' }).success).toBe(false);
    expect(landingVideoManifestEntrySchema.safeParse({ title: '   ', file: 'al-tiro.mp4' }).success).toBe(
      false,
    );
  });

  it.each([
    // Traversal and absolute paths can never name a file inside MEDIA_PATH.
    ['../al-tiro.db'],
    ['../../etc/passwd'],
    ['/var/data/media/landing/al-tiro.mp4'],
    ['/al-tiro.mp4'],
    ['landing/al-tiro.mp4'],
    ['landing\\al-tiro.mp4'],
    ['..\\al-tiro.mp4'],
    // A name that only looks like a filename but escapes when joined.
    ['a..mp4'],
    ['..mp4'],
    // Dotfiles and missing/unsupported extensions are not served by the API.
    ['.al-tiro.mp4'],
    ['.al-tiro'],
    ['al-tiro'],
    ['al-tiro.exe'],
    ['al-tiro.mp4.exe'],
    ['al-tiro.jpg'],
    [''],
  ])('rejects a video file name that is not a bare .mp4/.webm filename (%s)', (file) => {
    expect(landingVideoManifestEntrySchema.safeParse({ title: 'Video', file }).success).toBe(false);
  });

  it('only accepts .mp4 and .webm videos, case-insensitively', () => {
    for (const file of ['al-tiro.mp4', 'al-tiro.webm', 'Al-Tiro.MP4', 'al-tiro-v2_final.webm']) {
      expect(landingVideoManifestEntrySchema.safeParse({ title: 'Video', file }).success, file).toBe(true);
    }
  });

  it('validates the poster and captions names and their extensions', () => {
    for (const poster of ['al-tiro.jpg', 'al-tiro.jpeg', 'al-tiro.webp', 'Al-Tiro.JPG']) {
      expect(
        landingVideoManifestEntrySchema.safeParse({ title: 'Video', file: 'a.mp4', poster }).success,
        poster,
      ).toBe(true);
    }
    for (const poster of ['al-tiro.png', 'al-tiro.gif', '../al-tiro.jpg', 'landing/a.webp', '.x.jpg']) {
      expect(
        landingVideoManifestEntrySchema.safeParse({ title: 'Video', file: 'a.mp4', poster }).success,
        poster,
      ).toBe(false);
    }
    expect(
      landingVideoManifestEntrySchema.safeParse({ title: 'Video', file: 'a.mp4', captions: 'a.es.vtt' })
        .success,
    ).toBe(true);
    for (const captions of ['a.es.srt', '../a.vtt', '/a.vtt', 'a..vtt', '.a.vtt']) {
      expect(
        landingVideoManifestEntrySchema.safeParse({ title: 'Video', file: 'a.mp4', captions }).success,
        captions,
      ).toBe(false);
    }
  });

  it('rejects a manifest that is not an array of entries', () => {
    expect(LandingVideoManifest.safeParse({ entries: [] }).success).toBe(false);
    expect(LandingVideoManifest.safeParse([{ title: 'Video', file: '../a.mp4' }]).success).toBe(false);
  });
});

/** #362: the API answers same-origin paths only, so the PWA never embeds a third-party URL. */
describe('landing videos response (#362)', () => {
  it('accepts the served entries, with null poster and captions when absent', () => {
    const response = [
      {
        title: 'Al Tiro en 90 segundos',
        src: '/media/landing/al-tiro.mp4',
        poster: '/media/landing/al-tiro.jpg',
        captions: '/media/landing/al-tiro.es.vtt',
      },
      {
        title: 'Cómo pagar con CoDi',
        src: '/media/landing/codi.webm',
        poster: null,
        captions: null,
      },
    ];
    expect(LandingVideosResponse.parse(response)).toEqual(response);
    expect(LandingVideosResponse.safeParse([]).success).toBe(true);
  });

  it('requires the path fields to be explicit (null, never omitted)', () => {
    const partial = { title: 'Video', src: '/media/landing/a.mp4' };
    expect(LandingVideoDto.safeParse(partial).success).toBe(false);
    expect(LandingVideoDto.safeParse({ ...partial, poster: null, captions: null }).success).toBe(true);
  });

  it.each([
    // Any origin other than this one would be a third-party video.
    ['https://example.com/al-tiro.mp4'],
    ['//example.com/al-tiro.mp4'],
    ['/media/al-tiro.mp4'],
    ['/media/landing'],
    ['/media/landing/../al-tiro.db'],
    ['/media/landing/a.exe'],
    ['media/landing/a.mp4'],
    [''],
  ])('rejects a src that is not a same-origin path under /media/landing/ (%s)', (src) => {
    expect(LandingVideoDto.safeParse({ title: 'Video', src, poster: null, captions: null }).success).toBe(
      false,
    );
  });

  it('rejects a poster or captions path outside /media/landing/', () => {
    for (const field of ['poster', 'captions'] as const) {
      expect(
        LandingVideoDto.safeParse({
          title: 'Video',
          src: '/media/landing/a.mp4',
          poster: null,
          captions: null,
          [field]: 'https://example.com/a.jpg',
        }).success,
        field,
      ).toBe(false);
    }
  });
});

describe('GET /v1/landing/videos endpoint (#362)', () => {
  it('is a public shopper endpoint documented in the contracts', () => {
    expect(ENDPOINTS.listLandingVideos).toMatchObject({
      method: 'GET',
      path: '/v1/landing/videos',
      audience: 'shopper',
      anonymous: true,
      response: LandingVideosResponse,
      errors: [],
    });
    expect(ENDPOINTS.listLandingVideos.summary.length).toBeGreaterThan(0);
  });
});
