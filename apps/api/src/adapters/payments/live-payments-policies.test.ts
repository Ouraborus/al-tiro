import { storeId } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import type { LivePaymentsPolicy } from '../../application/ports/live-payments-policy.js';
import { AllowAllLivePayments, AllowlistLivePayments } from './live-payments-policies.js';

describe('LivePaymentsPolicy adapters', () => {
  it('lets only the listed stores charge real money', () => {
    const policy: LivePaymentsPolicy = new AllowlistLivePayments([storeId('store-ejemplo')]);
    expect(policy.allowsLive(storeId('store-ejemplo'))).toBe(true);
    expect(policy.allowsLive(storeId('store-ajena'))).toBe(false);
    expect(new AllowlistLivePayments([]).allowsLive(storeId('store-ejemplo'))).toBe(false);
  });

  it('lets every store charge when the restriction is lifted', () => {
    const policy: LivePaymentsPolicy = new AllowAllLivePayments();
    expect(policy.allowsLive(storeId('store-ajena'))).toBe(true);
  });

  it('trusts the key-linked CoDi account only for a store named explicitly (#395)', () => {
    expect(
      new AllowlistLivePayments([storeId('store-ejemplo')]).trustsKeyLinkedAccount(storeId('store-ejemplo')),
    ).toBe(true);
    expect(
      new AllowlistLivePayments([storeId('store-ejemplo')]).trustsKeyLinkedAccount(storeId('store-ajena')),
    ).toBe(false);
    expect(new AllowAllLivePayments().trustsKeyLinkedAccount()).toBe(false);
  });
});
