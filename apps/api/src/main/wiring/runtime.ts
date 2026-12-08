import { randomUUID } from 'node:crypto';
import type { Clock, IdGenerator, Random } from '@al-tiro/domain';
import { SseClients } from '../../adapters/http/sse-clients.js';
import { JsonLogger } from '../../adapters/logging/json-logger.js';
import { InMemoryOperationCounters } from '../../adapters/observability/in-memory-operation-counters.js';
import { InMemoryJobRunRegistry } from '../../adapters/observability/job-run-registry.js';
import { InMemoryEventBus } from '../../adapters/realtime/in-memory-event-bus.js';
import { SecureIds } from '../../adapters/system/secure-ids.js';
import { SecureRandom } from '../../adapters/system/secure-random.js';
import { SystemClock } from '../../adapters/system/system-clock.js';
import type { Logger } from '../../application/ports/logger.js';
import type { CompositionOverrides } from './types.js';

/**
 * The process-wide primitives every other wiring module takes as input: the injected
 * clock/ids/random (§2.1), the logger, the money-path counters (#187), the in-process event bus,
 * the SSE stream registry (#178), the process instance id and the job-run registry (#221).
 * Composed once; nothing here is module state.
 */
export interface Runtime {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly random: Random;
  readonly logger: Logger;
  /**
   * This process's stable id (#221): the `JobLease` owner and the `instanceId` `/health` reports.
   * Generated once per process, never from the scripted `IdGenerator`.
   */
  readonly instanceId: string;
  /** When this process started composing; `/health` reports it so a restart is visible (#187). */
  readonly startedAt: Date;
  readonly counters: InMemoryOperationCounters;
  /** The last tick of every scheduled job, served by `/health` (#221). */
  readonly jobRuns: InMemoryJobRunRegistry;
  readonly events: InMemoryEventBus;
  readonly sseClients: SseClients;
}

export function wireRuntime(overrides: CompositionOverrides): Runtime {
  const clock = overrides.clock ?? new SystemClock();
  return {
    clock,
    ids: overrides.ids ?? new SecureIds(),
    random: overrides.random ?? new SecureRandom(),
    logger: overrides.logger ?? new JsonLogger(),
    instanceId: overrides.instanceId ?? `api-${randomUUID()}`,
    startedAt: clock.now(),
    counters: new InMemoryOperationCounters(),
    jobRuns: new InMemoryJobRunRegistry(),
    events: new InMemoryEventBus(),
    sseClients: new SseClients(),
  };
}
