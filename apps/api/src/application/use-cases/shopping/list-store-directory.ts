import type { PaymentMode } from '@al-tiro/domain';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';

/** Most stores one directory response carries: the list has no pagination yet (#341). */
export const STORE_DIRECTORY_MAX = 200;

/**
 * One store as the buyer's directory shows it: the name, the entry code its QR prints, and how
 * it collects money. Deliberately not the whole `Store`: ids, owners, payment accounts and
 * contact data never leave the tenant.
 */
export interface StoreDirectoryEntry {
  readonly name: string;
  readonly entryCode: string;
  readonly paymentMode: PaymentMode;
}

export interface ListStoreDirectoryDependencies {
  readonly stores: StoreRepository;
}

/**
 * The public buyer directory (#341): every store a buyer can enter, not suspended, sorted by
 * name. It used to be the seeded demonstration fixtures only; a merchant's store is listed now
 * because shoppers walk into it with the same QR. Reading is infallible: no stores is an empty
 * list, not an error.
 *
 * TODO(pagination): there is no cursor or page yet; the response caps at `STORE_DIRECTORY_MAX`.
 * When the platform grows past it, page this repository read and the endpoint together.
 */
export class ListStoreDirectory {
  constructor(private readonly deps: ListStoreDirectoryDependencies) {}

  async execute(): Promise<readonly StoreDirectoryEntry[]> {
    const stores = await this.deps.stores.listActive(STORE_DIRECTORY_MAX);
    return stores.map(({ name, entryCode, paymentMode }) => ({ name, entryCode, paymentMode }));
  }
}
