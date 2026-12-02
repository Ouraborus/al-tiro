import {
  EntryCode,
  Store,
  createProduct,
  err,
  ok,
  productId,
  storeId,
  suggestEntryCode,
  type Clock,
  type IdGenerator,
  type MerchantId,
  type Result,
} from '@al-tiro/domain';
import type { CatalogRepository } from '../../ports/repositories/catalog-repository.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import type { StoreDirectory } from '../../ports/store-directory.js';

export interface RegisterStoreInput {
  /** The signed-in merchant that will own the store (POST /v1/stores requires a session). */
  readonly merchantId: MerchantId;
  readonly name: string;
  readonly branch: string | null;
  /** Requested code. When omitted, one is derived from the name and made unique. */
  readonly entryCode?: string;
  /** Entry code of a store whose catalog is copied, so the new store is scannable at once. */
  readonly copyCatalogFrom?: string;
}

export type RegisterStoreError =
  'invalid-name' | 'invalid-branch' | 'invalid-entry-code' | 'entry-code-taken' | 'store-not-found';

export interface RegisterStoreOutput {
  readonly store: Store;
  /** Products copied into the new catalog (0 when none was requested). */
  readonly copiedProducts: number;
}

export interface RegisterStoreDependencies {
  readonly stores: StoreRepository;
  readonly catalog: CatalogRepository;
  readonly directory: StoreDirectory;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

const MAX_CODE_ATTEMPTS = 5;

/**
 * Registers a store that collects with the simulated provider.
 *
 * Real charges need the merchant's own pey account and, during the hackathon, only the demo store
 * may move real money (rules §7.3(c)), so every store created here starts in `demo` mode. The
 * catalog can be copied from another store so the new one is usable immediately.
 */
export class RegisterStore {
  constructor(private readonly deps: RegisterStoreDependencies) {}

  async execute(input: RegisterStoreInput): Promise<Result<RegisterStoreOutput, RegisterStoreError>> {
    const entryCode = await this.resolveEntryCode(input);
    if (!entryCode.ok) return err(entryCode.error);

    const store = Store.register({
      id: storeId(this.deps.ids.next()),
      name: input.name,
      branch: input.branch,
      entryCode: entryCode.value,
      paymentMode: 'demo',
      merchantId: input.merchantId,
      now: this.deps.clock.now(),
    });
    if (!store.ok) return err(store.error);

    await this.deps.stores.save(store.value);

    const copiedProducts = input.copyCatalogFrom
      ? await this.copyCatalog(input.copyCatalogFrom, store.value)
      : 0;
    if (copiedProducts < 0) return err('store-not-found');
    return ok({ store: store.value, copiedProducts });
  }

  private async resolveEntryCode(
    input: RegisterStoreInput,
  ): Promise<Result<EntryCode, 'invalid-entry-code' | 'entry-code-taken'>> {
    if (input.entryCode !== undefined) {
      const parsed = EntryCode.parse(input.entryCode);
      if (!parsed.ok) return err('invalid-entry-code');
      if (await this.deps.stores.findByEntryCode(parsed.value.value)) return err('entry-code-taken');
      return ok(parsed.value);
    }

    const base = EntryCode.parse(suggestEntryCode(input.name));
    const slug = base.ok ? base.value.value : 'tienda';
    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
      const candidate = EntryCode.parse(attempt === 0 ? slug : `${slug}-${this.suffix()}`);
      if (!candidate.ok) continue;
      if (!(await this.deps.stores.findByEntryCode(candidate.value.value))) return ok(candidate.value);
    }
    return err('entry-code-taken');
  }

  /** Four characters from the id generator: enough to separate stores with the same name. */
  private suffix(): string {
    const raw = this.deps.ids
      .next()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
    return (raw + 'tienda').slice(0, 4);
  }

  /** Copies every product of the source store. Returns the count, or -1 when the store is unknown. */
  private async copyCatalog(sourceEntryCode: string, store: Store): Promise<number> {
    const source = await this.deps.directory.findByEntryCode(sourceEntryCode);
    if (!source) return -1;

    const products = await this.deps.catalog.listByStore(source.id);
    let copied = 0;
    for (const product of products) {
      const copy = createProduct({
        id: productId(this.deps.ids.next()),
        storeId: store.id,
        name: product.name,
        barcode: product.barcode,
        pricing: product.pricing,
      });
      if (!copy.ok) continue;
      const saved = await this.deps.catalog.save(copy.value);
      if (saved.ok) copied += 1;
    }
    return copied;
  }
}
