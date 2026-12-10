import { ENDPOINTS, LandingVideosResponse } from '@al-tiro/contracts';
import { Router } from 'express';
import type { LandingMedia } from '../../application/ports/landing-media.js';
import { route } from './http-support.js';

/**
 * `GET /v1/landing/videos` (#362): the videos the public landing page may play, already resolved
 * to same-origin `/media/landing/...` paths. Anonymous on purpose: a visitor learns what Al Tiro
 * is before creating an account.
 *
 * The response is validated against the contracts schema before it leaves the process, so the PWA
 * can trust every `src`/`poster`/`captions` it receives. The short cache is deliberate: video
 * files can be replaced on the disk without a deploy.
 */
export function landingRoutes(media: LandingMedia): Router {
  const router = Router();
  router.get(route(ENDPOINTS.listLandingVideos), async (_req, res) => {
    const videos = LandingVideosResponse.parse(await media.listVideos());
    res.set('cache-control', 'public, max-age=300').json(videos);
  });
  return router;
}
