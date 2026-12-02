import { DEMO_STORE, FixedClock, OTHER_STORE, SequentialIds } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { FakePaymentGateway } from './fake-payment-gateway.js';
import { StaticPaymentGatewayResolver } from './static-payment-gateway-resolver.js';

describe('StaticPaymentGatewayResolver', () => {
  const gateway = new FakePaymentGateway({
    clock: new FixedClock(),
    ids: new SequentialIds(),
    webhookSecret: 's',
  });
  const resolver = new StaticPaymentGatewayResolver([[DEMO_STORE, gateway]]);

  it('returns the gateway connected to the store', async () => {
    expect(await resolver.forStore(DEMO_STORE)).toEqual({ ok: true, value: gateway });
  });

  it('refuses stores that have not connected a payment account', async () => {
    expect(await resolver.forStore(OTHER_STORE)).toEqual({ ok: false, error: 'store-not-connected' });
  });
});
