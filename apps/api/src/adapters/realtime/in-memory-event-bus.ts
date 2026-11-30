import type { DomainEvent } from '@al-tiro/domain';
import type { EventPublisher } from '../../application/ports/event-publisher.js';
import type { EventSubscriber } from '../../application/ports/event-subscriber.js';

/**
 * In-process pub/sub. Enough for one API instance; with several instances this becomes a
 * Redis or Postgres LISTEN/NOTIFY adapter behind the same ports (docs/ARCHITECTURE.md).
 */
export class InMemoryEventBus implements EventPublisher, EventSubscriber {
  private readonly listeners = new Set<(event: DomainEvent) => void>();

  publish(event: DomainEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // A broken listener (e.g. a closed connection) must not affect the publisher.
      }
    }
  }

  subscribe(listener: (event: DomainEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get listenerCount(): number {
    return this.listeners.size;
  }
}
