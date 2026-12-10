import { describe, expect, it } from 'vitest';
import { StoreDirectoryEntryDto, StoreDirectoryResponse } from './store.js';

/**
 * The buyer's store directory (#341) is public and visible to every visitor, so the contract is
 * the place that keeps tenant-only data out of it.
 */
describe('store directory contract (#341)', () => {
  const entry = {
    name: 'Abarrotes La Esquina',
    entryCode: 'abarrotes-la-esquina',
    paymentMode: 'demo' as const,
  };

  it('carries only what a buyer needs: name, entry code and payment mode', () => {
    expect(StoreDirectoryResponse.parse({ stores: [entry] })).toEqual({ stores: [entry] });

    // Ids, owners, payment accounts and contact data never cross, even when a caller adds them:
    // the parsed DTO is exactly the three public fields.
    const parsed = StoreDirectoryEntryDto.parse({
      ...entry,
      id: 'store-1',
      merchantId: 'merchant-1',
      paymentAccount: { apiKeyId: 'key-1' },
      email: 'duena@ejemplo.mx',
    });
    expect(Object.keys(parsed).sort()).toEqual(['entryCode', 'name', 'paymentMode']);
  });

  it('rejects a payment mode that is not live or demo', () => {
    expect(StoreDirectoryEntryDto.safeParse({ ...entry, paymentMode: 'card' }).success).toBe(false);
    expect(StoreDirectoryEntryDto.safeParse({ name: 'X', entryCode: 'x' }).success).toBe(false);
  });
});
