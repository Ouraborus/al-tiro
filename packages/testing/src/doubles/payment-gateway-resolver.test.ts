import { describe, expect, it } from 'vitest';
import { DEMO_STORE, OTHER_STORE } from '../builders/domain-builders.js';
import { StaticPaymentGatewayResolver } from './payment-gateway-resolver.js';

/** Structurally a PaymentGateway: the double does not depend on the API's port type. */
const gateway = { name: 'scripted gateway' };

describe('StaticPaymentGatewayResolver', () => {
  const resolver = new StaticPaymentGatewayResolver([[DEMO_STORE, gateway]]);

  it('returns the gateway connected to the store', async () => {
    expect(await resolver.forStore(DEMO_STORE)).toEqual({ ok: true, value: gateway });
  });

  it('refuses stores that have not connected a payment account', async () => {
    expect(await resolver.forStore(OTHER_STORE)).toEqual({ ok: false, error: 'store-not-connected' });
  });
});
