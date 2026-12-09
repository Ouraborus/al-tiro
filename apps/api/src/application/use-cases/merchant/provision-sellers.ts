import {
  MAX_MERCHANT_NAME,
  Merchant,
  Store,
  merchantId,
  normalizeMerchantEmail,
  type Clock,
  type IdGenerator,
  type StoreId,
} from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { PasswordHasher } from '../../ports/password-hasher.js';
import { EmailInUseError, type MerchantRepository } from '../../ports/repositories/merchant-repository.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';

/** One configured seller: the store the team owns and the email it signs in with. */
export interface SellerProvision {
  readonly storeId: StoreId;
  readonly email: string;
}

export interface ProvisionSellersInput {
  /** `OPERATOR_SELLERS`: ordered `storeId=email` pairs from configuration. */
  readonly sellers: readonly SellerProvision[];
  /** `OPERATOR_SELLER_PASSWORD`: the password every configured account signs in with. */
  readonly password: string;
}

export interface ProvisionSellersResult {
  readonly created: number;
  /**
   * Existing sellers whose password hash was rewritten because the configured secret changed, or
   * whose store was bound to them for the first time.
   */
  readonly updated: number;
  /** Pairs left alone: unknown store, another role's email, or a store owned by someone else. */
  readonly skipped: number;
}

export interface ProvisionSellersDependencies {
  readonly merchants: MerchantRepository;
  /**
   * The store repository, not the read-only directory: binding a store needs the aggregate and
   * its `merchantId`, which the shopping-flow `StoreDirectory` does not expose.
   */
  readonly stores: StoreRepository;
  readonly passwords: PasswordHasher;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  readonly logger: Logger;
}

/**
 * Provisions operator seller (owner) accounts from configuration at boot (#332).
 *
 * `OPERATOR_REVIEWERS` (#291) gave a deployment without shell access a reviewer for a real store;
 * this is the same mechanism for the **owner**. The team needs one to load the real catalog of the
 * fixture store `katia` — scan the barcode, type the name and the price — and to see its sales at
 * `/panel`, which is impossible while the fixture has no owner (ADR-0021). Like the reviewer run,
 * this is configuration, never a provisioning endpoint.
 *
 * The run is idempotent and safe on every boot:
 * - a configured store must exist, otherwise the pair is logged as a warning and skipped (a
 *   tenant may register its store after the first boot);
 * - an email nobody uses becomes a `seller` account;
 * - an email already used by a seller keeps the account: its password hash is rewritten only when
 *   the configured secret changed, and it is bound to the store when it does not own it yet;
 * - an email used by another role, or a store already owned by another merchant, is never
 *   converted and never stolen: the pair is logged as a warning and skipped before anything is
 *   written, so a skipped run leaves both the account and the store untouched.
 *
 * The plaintext password is never logged, stored or returned; only the hash the `PasswordHasher`
 * derives reaches the account. Emails may appear in warnings so an operator can fix the setup.
 */
export class ProvisionSellers {
  constructor(private readonly deps: ProvisionSellersDependencies) {}

  async execute(input: ProvisionSellersInput): Promise<ProvisionSellersResult> {
    let created = 0;
    let updated = 0;
    let skipped = 0;

    for (const configured of input.sellers) {
      const store = await this.deps.stores.findById(configured.storeId);
      if (store === null) {
        this.deps.logger.warn('operator seller skipped: unknown store', {
          storeId: configured.storeId,
          email: configured.email,
        });
        skipped += 1;
        continue;
      }

      const email = normalizeMerchantEmail(configured.email);
      const existing = await this.deps.merchants.findByEmail(email);
      if (existing !== null && existing.role !== 'seller') {
        // Never convert an account: it may be a real person's buyer, reviewer or admin login.
        this.deps.logger.warn('operator seller skipped: email belongs to another account', {
          storeId: configured.storeId,
          email,
        });
        skipped += 1;
        continue;
      }
      // Checked before any write: a store owned by another merchant is left exactly as it was,
      // whether the configured email is new or an existing seller's.
      if (store.merchantId !== null && store.merchantId !== existing?.id) {
        this.deps.logger.warn('operator seller skipped: store belongs to another merchant', {
          storeId: configured.storeId,
          email,
        });
        skipped += 1;
        continue;
      }

      if (existing === null) {
        if (await this.create(store, email, input.password)) created += 1;
        else skipped += 1;
        continue;
      }

      if (await this.update(existing, store, input.password)) updated += 1;
    }

    // Counts only: no emails and, obviously, never the password.
    this.deps.logger.info('operator sellers provisioned', { created, updated, skipped });
    return { created, updated, skipped };
  }

  /** Creates the seller and binds the store; `false` when another process took the email first. */
  private async create(store: Store, email: string, password: string): Promise<boolean> {
    const hash = await this.deps.passwords.hash(password);
    const account = Merchant.register({
      id: merchantId(this.deps.ids.next()),
      // The display name a team account gets from its store; operators do not provide names.
      name: `Vendedor de ${store.name}`.slice(0, MAX_MERCHANT_NAME),
      email,
      password: hash,
      role: 'seller',
      now: this.deps.clock.now(),
    });
    if (!account.ok) {
      // Configuration is validated at boot; reaching this is a programming error, not a skip.
      throw new Error(`OPERATOR_SELLERS: the seller for ${store.id} is invalid (${account.error})`);
    }
    if (!(await this.save(account.value, store.id, email))) return false;
    await this.bind(store, account.value);
    return true;
  }

  /** Rewrites the hash when the configured secret changed, and binds an unowned store. */
  private async update(existing: Merchant, store: Store, password: string): Promise<boolean> {
    let seller = existing;
    let changed = false;
    if (seller.password === null || !(await this.deps.passwords.verify(password, seller.password))) {
      const hash = await this.deps.passwords.hash(password);
      seller = Merchant.restore({ ...seller.toSnapshot(), password: hash });
      if (!(await this.save(seller, store.id, existing.email))) return false;
      changed = true;
    }
    if (store.merchantId === null) {
      await this.bind(store, seller);
      changed = true;
    }
    return changed;
  }

  /** Points the store at the seller, keeping everything else the fixture or tenant saved. */
  private async bind(store: Store, seller: Merchant): Promise<void> {
    if (store.merchantId === seller.id) return;
    await this.deps.stores.save(Store.restore({ ...store.toSnapshot(), merchantId: seller.id }));
  }

  /** Saves, turning a lost race on the email's unique index into the same "skip" as boot. */
  private async save(account: Merchant, storeId: StoreId, email: string): Promise<boolean> {
    try {
      await this.deps.merchants.save(account);
      return true;
    } catch (error) {
      if (error instanceof EmailInUseError) {
        this.deps.logger.warn('operator seller skipped: email taken during provisioning', {
          storeId,
          email,
        });
        return false;
      }
      throw error;
    }
  }
}
