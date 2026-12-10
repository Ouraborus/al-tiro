import * as z from 'zod/mini';

/**
 * #362: the landing page videos are self-hosted on the Render disk (`MEDIA_PATH`), never a third
 * party, so the PWA can keep `default-src 'self'` and every video is same-origin.
 *
 * `MEDIA_PATH/landing/videos.json` is edited by hand in the Render shell. The manifest schema is
 * the only thing standing between a typo there and a path outside the media directory: every name
 * is a bare filename with a fixed extension — no separators, no `..`, no dotfile, no absolute path.
 */

/** The same-origin route the API serves the media from. */
export const LANDING_MEDIA_ROUTE = '/media/landing/';

const MAX_FILENAME_LENGTH = 200;

/** `^[A-Za-z0-9][A-Za-z0-9._-]*$`: a filename with no `/`, `\`, `:` or leading dot. */
const BARE_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** A bare filename ending in one of `extensions` (case-insensitive) and never containing `..`. */
function bareFilename(extensions: readonly string[], label: string) {
  return z.string().check(
    z.minLength(1),
    z.maxLength(MAX_FILENAME_LENGTH),
    z.regex(BARE_FILENAME),
    z.regex(new RegExp(`\\.(?:${extensions.join('|')})$`, 'i')),
    z.refine((value) => !value.includes('..'), `${label} must not contain ".."`),
  );
}

/** One entry of `videos.json`, as written by hand on the disk. */
export const landingVideoManifestEntrySchema = z.object({
  /** Shown as the video caption; a video with no title is useless to a visitor. */
  title: z.string().check(z.minLength(1), z.regex(/\S/, 'title must not be blank')),
  /** Bare video filename next to `videos.json`, e.g. `al-tiro.mp4`. */
  file: bareFilename(['mp4', 'webm'], 'file'),
  /** Optional poster next to `videos.json`, e.g. `al-tiro.jpg`. */
  poster: z.optional(bareFilename(['jpg', 'jpeg', 'webp'], 'poster')),
  /** Optional WebVTT captions next to `videos.json`, e.g. `al-tiro.es.vtt`. */
  captions: z.optional(bareFilename(['vtt'], 'captions')),
});
export type LandingVideoManifestEntry = z.infer<typeof landingVideoManifestEntrySchema>;

/** The whole `videos.json` file: an array of entries. An invalid one serves `[]`, never a 500. */
export const LandingVideoManifest = z.array(landingVideoManifestEntrySchema);
export type LandingVideoManifest = z.infer<typeof LandingVideoManifest>;

/** A same-origin path under `/media/landing/` for one of `extensions`. */
const servedMediaPath = (extensions: readonly string[]) =>
  z
    .string()
    .check(
      z.regex(
        new RegExp(`^${LANDING_MEDIA_ROUTE}[A-Za-z0-9][A-Za-z0-9._-]*\\.(?:${extensions.join('|')})$`, 'i'),
      ),
    );

/** One video the PWA can play: every URL is same-origin and already resolved by the API. */
export const LandingVideoDto = z.object({
  title: z.string(),
  /** `/media/landing/<file>`; the video's own URL, served with Range support. */
  src: servedMediaPath(['mp4', 'webm']),
  /** `/media/landing/<poster>` when the file exists, else `null`. */
  poster: z.nullable(servedMediaPath(['jpg', 'jpeg', 'webp'])),
  /** `/media/landing/<captions>` when the file exists, else `null`. */
  captions: z.nullable(servedMediaPath(['vtt'])),
});
export type LandingVideoDto = z.infer<typeof LandingVideoDto>;

/** `GET /v1/landing/videos`: the list the landing page renders (empty when there is no media). */
export const LandingVideosResponse = z.array(LandingVideoDto);
export type LandingVideosResponse = z.infer<typeof LandingVideosResponse>;
