import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import {
  LandingVideoManifest,
  type LandingVideoDto,
  type LandingVideoManifestEntry,
} from '@al-tiro/contracts';
import type { LandingMedia } from '../../application/ports/landing-media.js';
import type { Logger } from '../../application/ports/logger.js';

export interface MountedLandingMediaDependencies {
  /** `MEDIA_PATH`: the root of the deployment's media directory. */
  readonly rootPath: string;
  readonly logger: Logger;
}

/**
 * Real `LandingMedia` (#362): reads `MEDIA_PATH/landing/videos.json` on every call and returns the
 * entries whose files are actually on disk. The manifest is hand-edited in the Render shell, so a
 * missing file, a missing manifest or an invalid one degrades to an empty/short list with one
 * warning per adapter instance — never an exception and never a 500.
 *
 * Only names that the contracts schema accepts (bare filenames) are ever joined to the media root,
 * and the joined path is checked to stay inside `MEDIA_PATH/landing` anyway: the disk holds the
 * SQLite database too, one directory up.
 */
export class MountedLandingMedia implements LandingMedia {
  private readonly landingPath: string;
  private readonly manifestPath: string;
  /** One warning per problem per instance: a deployment without media must not flood the logs. */
  private readonly warned = new Set<'missing' | 'invalid'>();

  constructor(private readonly deps: MountedLandingMediaDependencies) {
    this.landingPath = resolve(deps.rootPath, 'landing');
    this.manifestPath = join(this.landingPath, 'videos.json');
  }

  async listVideos(): Promise<readonly LandingVideoDto[]> {
    const manifest = await this.readManifest();
    if (manifest === null) return [];

    const videos: LandingVideoDto[] = [];
    for (const entry of manifest) {
      const src = this.existingFile(entry.file);
      if (src === null) continue;
      videos.push({
        title: entry.title,
        src: `/media/landing/${entry.file}`,
        poster: entry.poster === undefined ? null : this.servedPath(entry.poster),
        captions: entry.captions === undefined ? null : this.servedPath(entry.captions),
      });
    }
    return videos;
  }

  /** The manifest entries, or `null` (with at most one warning) when there is nothing to read. */
  private async readManifest(): Promise<readonly LandingVideoManifestEntry[] | null> {
    let raw: string;
    try {
      raw = await readFile(this.manifestPath, 'utf8');
    } catch {
      this.warnOnce('missing', `landing videos manifest not found: ${this.manifestPath}`, {
        path: this.manifestPath,
      });
      return null;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.warnOnce('invalid', `landing videos manifest is invalid JSON: ${this.manifestPath}`, {
        path: this.manifestPath,
      });
      return null;
    }

    const manifest = LandingVideoManifest.safeParse(parsed);
    if (!manifest.success) {
      this.warnOnce('invalid', `landing videos manifest is invalid: ${this.manifestPath}`, {
        path: this.manifestPath,
        issues: manifest.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
      });
      return null;
    }
    return manifest.data;
  }

  /** `/media/landing/<name>` when the file exists on disk, else `null` (poster/captions). */
  private servedPath(name: string): string | null {
    return this.existingFile(name) === null ? null : `/media/landing/${name}`;
  }

  /** The absolute path of an existing media file, or `null` when it is missing or escapes. */
  private existingFile(name: string): string | null {
    const path = resolve(this.landingPath, name);
    // The contract already guarantees a bare filename; this is the second line of defence.
    if (!path.startsWith(`${this.landingPath}${sep}`)) return null;
    return existsSync(path) ? path : null;
  }

  private warnOnce(reason: 'missing' | 'invalid', message: string, context: Record<string, unknown>): void {
    if (this.warned.has(reason)) return;
    this.warned.add(reason);
    this.deps.logger.warn(message, context);
  }
}
