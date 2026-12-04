import { describe, expect, it } from 'vitest';
import { MerchantStoreRecord } from './merchant-store-record';
import { MemoryStore } from './storage/key-value-store';

const store = {
  id: 'store-1',
  name: 'Abarrotes La Esquina',
  branch: 'Centro',
  entryCode: 'abarrotes-la-esquina',
  paymentMode: 'demo' as const,
  entryPath: '/s/abarrotes-la-esquina',
  copiedProducts: 3,
  livePaymentsAllowed: false,
};

describe('MerchantStoreRecord', () => {
  it('remembers the last store created on the device', () => {
    const record = new MerchantStoreRecord(new MemoryStore());
    record.save(store);

    expect(record.load()).toEqual(store);
    expect(record.find('store-1')).toEqual(store);
  });

  it('only returns the record for the store being looked at', () => {
    const record = new MerchantStoreRecord(new MemoryStore());
    record.save(store);

    expect(record.find('store-2')).toBeNull();
  });

  it('ignores unreadable records and can be cleared on sign out', () => {
    const storeKv = new MemoryStore();
    const record = new MerchantStoreRecord(storeKv);
    storeKv.write('merchant-store', { id: 42 });
    expect(record.load()).toBeNull();

    record.save(store);
    record.clear();
    expect(record.load()).toBeNull();
  });
});
