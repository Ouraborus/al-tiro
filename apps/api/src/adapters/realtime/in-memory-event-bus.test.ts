import { checkoutId, storeId, type DomainEvent } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { InMemoryEventBus } from './in-memory-event-bus.js';

const event: DomainEvent = {
  type: 'PaymentExpired',
  storeId: storeId('s'),
  checkoutId: checkoutId('c'),
  occurredAt: new Date(),
};

describe('InMemoryEventBus', () => {
  it('delivers to subscribers until they unsubscribe', () => {
    const bus = new InMemoryEventBus();
    const received: DomainEvent[] = [];
    const unsubscribe = bus.subscribe((e) => received.push(e));
    bus.publish(event);
    unsubscribe();
    bus.publish(event);
    expect(received).toHaveLength(1);
    expect(bus.listenerCount).toBe(0);
  });

  it('isolates the publisher from failing listeners', () => {
    const bus = new InMemoryEventBus();
    const received: DomainEvent[] = [];
    bus.subscribe(() => {
      throw new Error('closed connection');
    });
    bus.subscribe((e) => received.push(e));
    expect(() => bus.publish(event)).not.toThrow();
    expect(received).toHaveLength(1);
  });
});
