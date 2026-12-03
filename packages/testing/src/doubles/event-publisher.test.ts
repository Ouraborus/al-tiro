import { checkoutId } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { DEMO_STORE } from '../builders/domain-builders.js';
import { RecordingEventPublisher } from './event-publisher.js';

describe('RecordingEventPublisher', () => {
  it('keeps every event it publishes, in order', () => {
    const publisher = new RecordingEventPublisher();
    publisher.publish({
      type: 'PaymentExpired',
      storeId: DEMO_STORE,
      occurredAt: new Date(0),
      checkoutId: checkoutId('co-1'),
    });
    publisher.publish({
      type: 'PaymentFailed',
      storeId: DEMO_STORE,
      occurredAt: new Date(0),
      checkoutId: checkoutId('co-1'),
      reason: 'rejected-by-bank',
    });

    expect(publisher.events.map((event) => event.type)).toEqual(['PaymentExpired', 'PaymentFailed']);
  });
});
