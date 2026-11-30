import type { DomainEvent } from '@al-tiro/domain';

/** Port: listen to domain events (used by realtime delivery to shoppers). */
export interface EventSubscriber {
  /** Returns a function that removes the listener. */
  subscribe(listener: (event: DomainEvent) => void): () => void;
}
