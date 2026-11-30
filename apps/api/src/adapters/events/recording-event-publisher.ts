import type { DomainEvent } from '@al-tiro/domain';
import type { EventPublisher } from '../../application/ports/event-publisher.js';

/** In-memory publisher that keeps every event. Used in tests and until realtime lands (#10). */
export class RecordingEventPublisher implements EventPublisher {
  readonly events: DomainEvent[] = [];

  publish(event: DomainEvent): void {
    this.events.push(event);
  }
}
