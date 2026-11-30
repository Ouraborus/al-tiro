import type { DomainEvent } from '@al-tiro/domain';

/** Port: publishes domain events to realtime channels, metrics and audit trails. */
export interface EventPublisher {
  publish(event: DomainEvent): void;
}
