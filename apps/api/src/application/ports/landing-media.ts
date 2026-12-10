import type { LandingVideoDto } from '@al-tiro/contracts';

/**
 * Port: the landing page videos. `packages/contracts` owns the shape; this port only says the API
 * can list the videos a visitor may play, already resolved to same-origin media paths (#362).
 *
 * Adapters: `MountedLandingMedia` reads the manifest under `MEDIA_PATH` (the Render disk), and
 * `InMemoryLandingMedia` is the fake used when the deployment has no media and by tests (AGENTS.md
 * §2.4). Nothing here knows about Express, `fs` or the filesystem layout.
 */
export interface LandingMedia {
  /**
   * The videos to show, in manifest order. Never throws for a missing/invalid manifest or a
   * missing file: the landing page degrades to fewer videos or to an absent section, never to an
   * error the visitor would see.
   */
  listVideos(): Promise<readonly LandingVideoDto[]>;
}
