/**
 * Service worker entry, built to `/sw.js` (see `vite.config.ts`). The placeholder below is
 * replaced at build time with the list of files to precache and a content-derived version.
 */
import { startWorker, type PrecacheManifest, type WorkerScopeLike } from './precache-worker';

const manifest = '__AT_PRECACHE_MANIFEST__' as unknown as PrecacheManifest;

startWorker(self as unknown as WorkerScopeLike, { manifest });
