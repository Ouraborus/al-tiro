import type { DomainEvent } from '@al-tiro/domain';

/**
 * Test double of the API's `EventPublisher` port: keeps every event that a use case publishes so
 * a test can assert on it. It sits with the other doubles instead of under `apps/api/src/adapters`,
 * where it would read as production wiring (#189).
 */
export class RecordingEventPublisher {
  readonly events: DomainEvent[] = [];

  publish(event: DomainEvent): void {
    this.events.push(event);
  }
}
