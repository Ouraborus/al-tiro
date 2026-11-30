import type { Express } from 'express';
import { createHttpApp } from '../adapters/http/create-http-app.js';
import { SystemClock } from '../adapters/system/system-clock.js';
import type { Clock } from '../application/ports/clock.js';
import type { AppConfig } from './config.js';

/** Optional overrides so tests can swap any adapter without touching the rest of the wiring. */
export interface CompositionOverrides {
  readonly clock?: Clock;
}

/**
 * The only place where adapters are chosen and wired (AGENTS.md §2.5).
 * Adapter selection by `config.adapters` grows here as ports are added (fake | sandbox | production).
 */
export function composeApp(config: AppConfig, overrides: CompositionOverrides = {}): Express {
  const clock = overrides.clock ?? new SystemClock();
  return createHttpApp({ clock, adapters: config.adapters });
}
