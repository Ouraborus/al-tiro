import type { LandingVideoDto } from '@al-tiro/contracts';
import type { LandingMedia } from '../../application/ports/landing-media.js';

/**
 * Fake `LandingMedia` (AGENTS.md §2.4): a fixed list, no filesystem. It is the adapter the API
 * wires when `MEDIA_PATH` is unset — a deployment without media answers `[]` — and the double the
 * route and PWA tests drive.
 */
export class InMemoryLandingMedia implements LandingMedia {
  constructor(private readonly videos: readonly LandingVideoDto[] = []) {}

  listVideos(): Promise<readonly LandingVideoDto[]> {
    return Promise.resolve(this.videos);
  }
}
