import type { DatabaseSync } from 'node:sqlite';
import {
  Cart,
  Checkout,
  Merchant,
  MerchantIdentity,
  MerchantSession,
  Receipt,
  ShoppingSession,
  Store,
  err,
  merchantId,
  ok,
  storeId,
  type Barcode,
  type CartId,
  type CartSnapshot,
  type CheckoutId,
  type CheckoutNeedsReview,
  type CheckoutSnapshot,
  type MerchantId,
  type MerchantIdentityProvider,
  type MerchantIdentitySnapshot,
  type MerchantSessionSnapshot,
  type MerchantSnapshot,
  type PaymentRequestId,
  type Product,
  type ProductId,
  type ReceiptId,
  type ReceiptSnapshot,
  type Result,
  type SessionId,
  type ShoppingSessionSnapshot,
  type StoreId,
  type StoreSnapshot,
} from '@al-tiro/domain';
import {
  retryAfterSeconds,
  type AuthAttemptDecision,
  type AuthAttemptLimit,
  type AuthAttemptStore,
} from '../../../application/ports/auth-attempt-store.js';
import type {
  ProviderEventClaimResult,
  ProviderEventIdentity,
  ProviderEventStore,
} from '../../../application/ports/provider-event-store.js';
import {
  EmailInUseError,
  IdentityInUseError,
  type MerchantIdentityRepository,
  type MerchantRepository,
  type MerchantSessionRepository,
  type ReviewerAssignmentRepository,
} from '../../../application/ports/repositories/index.js';
import {
  ApiKeyInUseError,
  type StoreRepository,
} from '../../../application/ports/repositories/store-repository.js';
import type {
  AuditCheckEvidence,
  AuditCheckRecord,
  AuditCheckRepository,
  AuditCheckUpsertResult,
  RecentChecksQuery,
} from '../../../application/ports/repositories/audit-check-repository.js';
import type {
  BuyerPurchaseQuery,
  CartRepository,
  CatalogRepository,
  CatalogSaveError,
  CheckoutRepository,
  CheckoutSaveResult,
  ReceiptRepository,
  ReceiptSaveResult,
  Repositories,
  SaveOutcome,
  SessionRepository,
} from '../../../application/ports/repositories/index.js';
import { decode, encode } from './json-codec.js';
import { SqliteGlobalInvoiceRepository, SqliteJobLease } from './sqlite-global-invoices.js';
import { SqliteMetricsRepository } from './sqlite-metrics-repository.js';

/** Decodes a `data` column and rebuilds the aggregate, or returns null when there is no row. */
function one<Snapshot, T>(row: unknown, restore: (snapshot: Snapshot) => T): T | null {
  if (row === undefined) return null;
  return restore(decode<Snapshot>((row as { data: string }).data));
}

export class SqliteCatalogRepository implements CatalogRepository {
  constructor(private readonly db: DatabaseSync) {}

  async findById(id: ProductId): Promise<Product | null> {
    return one(this.db.prepare('SELECT data FROM products WHERE id = ?').get(id), (p: Product) => p);
  }

  async findByBarcode(
    storeId: StoreId,
    barcode: Barcode,
    options?: { readonly includeRemoved?: boolean },
  ): Promise<Product | null> {
    const sql =
      options?.includeRemoved === true
        ? 'SELECT data FROM products WHERE store_id = ? AND barcode = ?'
        : 'SELECT data FROM products WHERE store_id = ? AND barcode = ? AND removed_at IS NULL';
    const row = this.db.prepare(sql).get(storeId, barcode.value);
    return one(row, (p: Product) => p);
  }

  async findByItemCode(storeId: StoreId, itemCode: string): Promise<Product | null> {
    const row = this.db
      .prepare('SELECT data FROM products WHERE store_id = ? AND item_code = ? AND removed_at IS NULL')
      .get(storeId, itemCode);
    return one(row, (p: Product) => p);
  }

  async listByStore(storeId: StoreId): Promise<readonly Product[]> {
    const rows = this.db
      .prepare('SELECT data FROM products WHERE store_id = ? AND removed_at IS NULL')
      .all(storeId) as {
      data: string;
    }[];
    return rows.map((r) => decode<Product>(r.data)).sort((a, b) => a.name.localeCompare(b.name, 'es-MX'));
  }

  async save(product: Product): Promise<Result<void, CatalogSaveError>> {
    const itemCode = product.pricing.kind === 'weighted' ? product.pricing.itemCode : null;
    try {
      this.db
        .prepare(
          `INSERT INTO products (id, store_id, name, barcode, item_code, removed_at, data)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET store_id = excluded.store_id, name = excluded.name,
             barcode = excluded.barcode, item_code = excluded.item_code,
             removed_at = excluded.removed_at, data = excluded.data`,
        )
        .run(
          product.id,
          product.storeId,
          product.name,
          product.barcode?.value ?? null,
          itemCode,
          product.removedAt?.toISOString() ?? null,
          encode(product),
        );
      return ok(undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('products.store_id, products.barcode')) return err('duplicate-barcode');
      if (message.includes('products.store_id, products.item_code')) return err('duplicate-item-code');
      throw error;
    }
  }
}

export class SqliteSessionRepository implements SessionRepository {
  constructor(private readonly db: DatabaseSync) {}

  async findById(id: SessionId): Promise<ShoppingSession | null> {
    return one(
      this.db.prepare('SELECT data FROM sessions WHERE id = ?').get(id),
      (s: ShoppingSessionSnapshot) => ShoppingSession.restore(s),
    );
  }

  async save(session: ShoppingSession, expectedVersion?: number): Promise<SaveOutcome> {
    const expected = expectedVersion ?? null;
    const result = this.db
      .prepare(
        `INSERT INTO sessions (id, store_id, expires_at, version, data) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at,
           version = excluded.version
         WHERE ? IS NULL OR sessions.version = ?`,
      )
      .run(
        session.id,
        session.storeId,
        session.expiresAt.toISOString(),
        session.version,
        encode(session.toSnapshot()),
        expected,
        expected,
      );
    return Number(result.changes) === 0 ? 'stale' : 'saved';
  }

  /** Bounded by `limit` (migration 18's index): oldest expiries first, one store only. */
  async deleteExpiredBefore(storeId: StoreId, cutoff: Date, limit: number): Promise<number> {
    const result = this.db
      .prepare(
        `DELETE FROM sessions WHERE id IN (
           SELECT id FROM sessions
           WHERE store_id = ? AND expires_at IS NOT NULL AND expires_at < ?
           ORDER BY expires_at, id
           LIMIT ?
         )`,
      )
      .run(storeId, cutoff.toISOString(), limit);
    return Number(result.changes);
  }
}

export class SqliteCartRepository implements CartRepository {
  constructor(private readonly db: DatabaseSync) {}

  async findById(id: CartId): Promise<Cart | null> {
    return one(this.db.prepare('SELECT data FROM carts WHERE id = ?').get(id), (s: CartSnapshot) =>
      Cart.restore(s),
    );
  }

  async findBySessionId(sessionId: SessionId): Promise<Cart | null> {
    return one(
      this.db.prepare('SELECT data FROM carts WHERE session_id = ?').get(sessionId),
      (s: CartSnapshot) => Cart.restore(s),
    );
  }

  async save(cart: Cart, expectedVersion?: number): Promise<SaveOutcome> {
    const expected = expectedVersion ?? null;
    const result = this.db
      .prepare(
        `INSERT INTO carts (id, store_id, session_id, version, data) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET data = excluded.data, version = excluded.version
         WHERE ? IS NULL OR carts.version = ?`,
      )
      .run(
        cart.id,
        cart.storeId,
        cart.sessionId,
        cart.version,
        encode(cart.toSnapshot()),
        expected,
        expected,
      );
    return Number(result.changes) === 0 ? 'stale' : 'saved';
  }

  /**
   * A cart is dated by its session (its retention is the session's expiry), so the delete joins
   * `sessions.expires_at` (migration 18). The sweep runs carts before sessions, so the session row
   * is still there to read.
   */
  async deleteExpiredBefore(storeId: StoreId, cutoff: Date, limit: number): Promise<number> {
    const result = this.db
      .prepare(
        `DELETE FROM carts WHERE id IN (
           SELECT c.id FROM carts c
           JOIN sessions s ON s.id = c.session_id AND s.store_id = c.store_id
           WHERE c.store_id = ? AND s.expires_at IS NOT NULL AND s.expires_at < ?
           ORDER BY s.expires_at, c.id
           LIMIT ?
         )`,
      )
      .run(storeId, cutoff.toISOString(), limit);
    return Number(result.changes);
  }
}

export class SqliteCheckoutRepository implements CheckoutRepository {
  constructor(private readonly db: DatabaseSync) {}

  async findById(id: CheckoutId): Promise<Checkout | null> {
    return one(this.db.prepare('SELECT data FROM checkouts WHERE id = ?').get(id), (s: CheckoutSnapshot) =>
      Checkout.restore(s),
    );
  }

  async findByPaymentRequestId(id: PaymentRequestId): Promise<Checkout | null> {
    const row = this.db.prepare('SELECT data FROM checkouts WHERE payment_request_id = ?').get(id);
    return one(row, (s: CheckoutSnapshot) => Checkout.restore(s));
  }

  async findLatestBySessionId(sessionId: SessionId): Promise<Checkout | null> {
    const row = this.db
      .prepare('SELECT data FROM checkouts WHERE session_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(sessionId);
    return one(row, (s: CheckoutSnapshot) => Checkout.restore(s));
  }

  async listRequested(): Promise<readonly Checkout[]> {
    const rows = this.db
      .prepare("SELECT data FROM checkouts WHERE status = 'requested' ORDER BY created_at ASC")
      .all() as { data: string }[];
    return rows.map((r) => Checkout.restore(decode<CheckoutSnapshot>(r.data)));
  }

  /**
   * #342: `checkouts_buyer_paid` serves `(buyer_account_id, paid_at)`; ISO instants compare
   * correctly as text, so the exclusive cursor is a plain `paid_at < ?` and `id` keeps ties
   * deterministic. Only `paid` rows with an owner are purchases.
   */
  async listPaidByBuyer(
    buyerId: MerchantId,
    { before, limit }: BuyerPurchaseQuery,
  ): Promise<readonly Checkout[]> {
    const cursor = before?.toISOString() ?? null;
    const rows = this.db
      .prepare(
        `SELECT data FROM checkouts
         WHERE status = 'paid' AND buyer_account_id = ? AND paid_at IS NOT NULL
           AND (? IS NULL OR paid_at < ?)
         ORDER BY paid_at DESC, id DESC
         LIMIT ?`,
      )
      .all(buyerId, cursor, cursor, limit) as { data: string }[];
    return rows.map((r) => Checkout.restore(decode<CheckoutSnapshot>(r.data)));
  }

  /** The deadline lives inside the snapshot, so the window is applied after decoding. */
  async listExpiredSince(since: Date): Promise<readonly Checkout[]> {
    const rows = this.db
      .prepare("SELECT data FROM checkouts WHERE status = 'expired' ORDER BY created_at ASC")
      .all() as { data: string }[];
    return rows
      .map((r) => Checkout.restore(decode<CheckoutSnapshot>(r.data)))
      .filter((c) => (c.paymentRequest?.expiresAt.getTime() ?? 0) >= since.getTime());
  }

  async findNeedsReview(storeId: StoreId): Promise<readonly Checkout[]> {
    const rows = this.db
      .prepare(
        `SELECT data FROM checkouts
         WHERE store_id = ? AND needs_review_at IS NOT NULL
         ORDER BY needs_review_at ASC`,
      )
      .all(storeId) as { data: string }[];
    return rows.map((row) => Checkout.restore(decode<CheckoutSnapshot>(row.data)));
  }

  async countNeedsReview(): Promise<number> {
    const row = this.db
      .prepare('SELECT COUNT(*) AS total FROM checkouts WHERE needs_review_at IS NOT NULL')
      .get() as { total: number };
    return row.total;
  }

  async markNeedsReview(id: CheckoutId, mark: CheckoutNeedsReview): Promise<void> {
    this.mutateMetadata(id, (checkout) =>
      checkout.markNeedsReview({ reason: mark.reason, outcome: mark.outcome, now: mark.recordedAt }),
    );
  }

  async clearNeedsReview(id: CheckoutId): Promise<void> {
    this.mutateMetadata(id, (checkout) => checkout.clearNeedsReview());
  }

  /**
   * Metadata-only write used by the needs-review mark (#180): it updates the snapshot and the
   * indexed column on the current row, so a concurrent settlement can never be clobbered and a
   * `paid` checkout (terminal for `save`) can still gain or lose the mark.
   */
  private mutateMetadata(id: CheckoutId, update: (checkout: Checkout) => Checkout): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db.prepare('SELECT data FROM checkouts WHERE id = ?').get(id) as
        { data: string } | undefined;
      if (row) {
        const updated = update(Checkout.restore(decode<CheckoutSnapshot>(row.data)));
        // The metadata write bumps the snapshot version (#175), so a settlement holding the old
        // version reloads instead of overwriting the mark.
        this.db
          .prepare('UPDATE checkouts SET needs_review_at = ?, version = ?, data = ? WHERE id = ?')
          .run(
            updated.needsReview?.recordedAt.toISOString() ?? null,
            updated.version,
            encode(updated.toSnapshot()),
            id,
          );
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async save(checkout: Checkout, expectedVersion?: number): Promise<CheckoutSaveResult> {
    const expected = expectedVersion ?? null;
    try {
      const result = this.db
        .prepare(
          `INSERT INTO checkouts (id, store_id, session_id, buyer_account_id, created_at, paid_at, payment_request_id, status, needs_review_at, version, simulated, data)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET payment_request_id = excluded.payment_request_id,
             buyer_account_id = excluded.buyer_account_id,
             status = excluded.status, paid_at = excluded.paid_at,
             needs_review_at = excluded.needs_review_at, version = excluded.version,
             simulated = excluded.simulated, data = excluded.data
           -- A paid checkout is terminal (#174) and a versioned write only lands on the version it
           -- loaded (#175); both are defence in depth for the stale-writer race.
           WHERE checkouts.status <> 'paid' AND (? IS NULL OR checkouts.version = ?)`,
        )
        .run(
          checkout.id,
          checkout.storeId,
          checkout.sessionId,
          checkout.buyerAccountId,
          checkout.createdAt.toISOString(),
          checkout.payment?.paidAt.toISOString() ?? null,
          checkout.paymentRequest?.id ?? null,
          checkout.status,
          checkout.needsReview?.recordedAt.toISOString() ?? null,
          checkout.version,
          // Derived copy of the immutable snapshot flag (#397); metrics split real from simulated.
          checkout.simulated ? 1 : 0,
          encode(checkout.toSnapshot()),
          expected,
          expected,
        );
      if (Number(result.changes) === 0) {
        // Refused: report the canonical row so the caller can reload instead of assuming it won.
        const stored = await this.findById(checkout.id);
        // A version mismatch is the primary signal (#175); `paid` terminality (#174) is the
        // second, and it must stay observable for the settlement's duplicate answer.
        if (stored !== null && expected !== null && stored.version !== expected) {
          return { saved: false, refusal: 'stale', stored };
        }
        return { saved: false, refusal: 'paid-is-terminal', stored };
      }
      return { saved: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      // The partial unique index of migration 13: another active checkout of this session won.
      if (message.includes('UNIQUE constraint failed: checkouts.session_id')) {
        return {
          saved: false,
          refusal: 'active-checkout-exists',
          stored: await this.findById(checkout.id),
        };
      }
      throw error;
    }
  }

  /**
   * The NOT EXISTS is the "refuse to orphan a receipt" rule (#105): a checkout referenced by a
   * receipt is skipped here and leaves with that receipt in the receipt sweep. `paid` checkouts are
   * never old-but-unsettled evidence, so they are skipped too.
   */
  async deleteUnpaidBefore(storeId: StoreId, cutoff: Date, limit: number): Promise<number> {
    const result = this.db
      .prepare(
        `DELETE FROM checkouts WHERE id IN (
           SELECT c.id FROM checkouts c
           WHERE c.store_id = ? AND c.status <> 'paid'
             AND c.created_at IS NOT NULL AND c.created_at < ?
             AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.checkout_id = c.id)
           ORDER BY c.created_at, c.id
           LIMIT ?
         )`,
      )
      .run(storeId, cutoff.toISOString(), limit);
    return Number(result.changes);
  }
}

export class SqliteReceiptRepository implements ReceiptRepository {
  constructor(private readonly db: DatabaseSync) {}

  async findById(id: ReceiptId): Promise<Receipt | null> {
    return one(this.db.prepare('SELECT data FROM receipts WHERE id = ?').get(id), (s: ReceiptSnapshot) =>
      Receipt.restore(s),
    );
  }

  async findByCheckoutId(id: CheckoutId): Promise<Receipt | null> {
    return one(
      this.db.prepare('SELECT data FROM receipts WHERE checkout_id = ?').get(id),
      (s: ReceiptSnapshot) => Receipt.restore(s),
    );
  }

  async listIssuedBetween(storeId: StoreId, from: Date, to: Date): Promise<readonly Receipt[]> {
    // ISO instants compare correctly as text; `receipts_store_issued` serves this query.
    const rows = this.db
      .prepare(
        `SELECT data FROM receipts WHERE store_id = ? AND issued_at >= ? AND issued_at < ?
         ORDER BY issued_at, id`,
      )
      .all(storeId, from.toISOString(), to.toISOString()) as { data: string }[];
    return rows.map((row) => Receipt.restore(decode<ReceiptSnapshot>(row.data)));
  }

  async save(receipt: Receipt, expectedVersion?: number): Promise<ReceiptSaveResult> {
    const expected = expectedVersion ?? null;
    const result = this.db
      .prepare(
        `INSERT INTO receipts (id, store_id, checkout_id, issued_at, total_centavos, version, simulated, data)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET data = excluded.data,
           issued_at = excluded.issued_at, total_centavos = excluded.total_centavos,
           version = excluded.version, simulated = excluded.simulated
         -- A versioned write only lands on the version it loaded (#175).
         WHERE ? IS NULL OR receipts.version = ?
         -- One receipt per checkout: a concurrent delivery that issued another one loses.
         ON CONFLICT (checkout_id) DO NOTHING`,
      )
      .run(
        receipt.id,
        receipt.storeId,
        receipt.checkoutId,
        receipt.issuedAt.toISOString(),
        receipt.total.centavos,
        receipt.version,
        // Derived copy of the immutable snapshot flag (#397); metrics split real from simulated.
        receipt.simulated ? 1 : 0,
        encode(receipt.toSnapshot()),
        expected,
        expected,
      );
    if (Number(result.changes) > 0) return 'saved';
    // Nothing was written: a version mismatch on an existing receipt, or a duplicate checkout.
    return (await this.findById(receipt.id)) === null ? 'duplicate' : 'stale';
  }

  /**
   * One transaction, so the receipt and its paid checkout leave together or not at all (#105):
   * a crash between the two deletes rolls both back and the next run retries. `limit` bounds the
   * batch; `receipts_store_issued` (migration 8) serves the lookup.
   */
  async deleteIssuedBefore(storeId: StoreId, cutoff: Date, limit: number): Promise<number> {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const expired = this.db
        .prepare(
          `SELECT id, checkout_id FROM receipts
           WHERE store_id = ? AND issued_at IS NOT NULL AND issued_at < ?
           ORDER BY issued_at, id
           LIMIT ?`,
        )
        .all(storeId, cutoff.toISOString(), limit) as { id: string; checkout_id: string }[];
      const deleteCheckout = this.db.prepare('DELETE FROM checkouts WHERE id = ?');
      const deleteReceipt = this.db.prepare('DELETE FROM receipts WHERE id = ?');
      for (const receipt of expired) {
        deleteCheckout.run(receipt.checkout_id);
        deleteReceipt.run(receipt.id);
      }
      this.db.exec('COMMIT');
      return expired.length;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}

export class SqliteMerchantRepository implements MerchantRepository {
  constructor(private readonly db: DatabaseSync) {}

  async findById(id: MerchantId): Promise<Merchant | null> {
    return one(this.db.prepare('SELECT data FROM merchants WHERE id = ?').get(id), (s: MerchantSnapshot) =>
      Merchant.restore(s),
    );
  }

  async findByEmail(email: string): Promise<Merchant | null> {
    return one(
      this.db.prepare('SELECT data FROM merchants WHERE email = ?').get(email),
      (s: MerchantSnapshot) => Merchant.restore(s),
    );
  }

  async list(): Promise<readonly Merchant[]> {
    const rows = this.db.prepare('SELECT data FROM merchants ORDER BY created_at ASC, id ASC').all() as {
      data: string;
    }[];
    return rows.map((row) => Merchant.restore(decode<MerchantSnapshot>(row.data)));
  }

  async listByEmployer(employerId: MerchantId): Promise<readonly Merchant[]> {
    const rows = this.db
      .prepare(
        `SELECT data FROM merchants
         WHERE json_extract(data, '$.employerId') = ?
         ORDER BY created_at ASC, id ASC`,
      )
      .all(employerId) as { data: string }[];
    return rows.map((row) => Merchant.restore(decode<MerchantSnapshot>(row.data)));
  }

  async save(merchant: Merchant): Promise<void> {
    // Same answer as the in-memory adapter instead of a raw constraint error from the index.
    const owner = this.db.prepare('SELECT id FROM merchants WHERE email = ?').get(merchant.email) as
      { id: string } | undefined;
    if (owner && owner.id !== merchant.id) throw new EmailInUseError(merchant.email);
    try {
      this.db
        .prepare(
          `INSERT INTO merchants (id, email, created_at, data) VALUES (?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET email = excluded.email, data = excluded.data`,
        )
        .run(merchant.id, merchant.email, merchant.createdAt.toISOString(), encode(merchant.toSnapshot()));
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message.includes('merchants.email')) throw new EmailInUseError(merchant.email);
      throw error;
    }
  }
}

export class SqliteMerchantIdentityRepository implements MerchantIdentityRepository {
  constructor(private readonly db: DatabaseSync) {}

  async find(provider: MerchantIdentityProvider, subject: string): Promise<MerchantIdentity | null> {
    return one(
      this.db
        .prepare('SELECT data FROM merchant_identities WHERE provider = ? AND subject = ?')
        .get(provider, subject),
      (s: MerchantIdentitySnapshot) => MerchantIdentity.restore(s),
    );
  }

  async save(identity: MerchantIdentity): Promise<void> {
    // Same answer as the in-memory adapter instead of a silent overwrite: the primary key is the
    // provider account, and only one merchant may own it.
    const owner = this.db
      .prepare('SELECT merchant_id FROM merchant_identities WHERE provider = ? AND subject = ?')
      .get(identity.provider, identity.subject) as { merchant_id: string } | undefined;
    if (owner && owner.merchant_id !== identity.merchantId) {
      throw new IdentityInUseError(identity.provider, identity.subject);
    }
    this.db
      .prepare(
        `INSERT INTO merchant_identities (provider, subject, merchant_id, email, created_at, data)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (provider, subject) DO UPDATE SET
           merchant_id = excluded.merchant_id, email = excluded.email,
           created_at = excluded.created_at, data = excluded.data`,
      )
      .run(
        identity.provider,
        identity.subject,
        identity.merchantId,
        identity.email,
        identity.createdAt.toISOString(),
        encode(identity.toSnapshot()),
      );
  }
}

export class SqliteMerchantSessionRepository implements MerchantSessionRepository {
  constructor(private readonly db: DatabaseSync) {}

  async findByTokenHash(tokenHash: string): Promise<MerchantSession | null> {
    return one(
      this.db.prepare('SELECT data FROM merchant_sessions WHERE token_hash = ?').get(tokenHash),
      (s: MerchantSessionSnapshot) => MerchantSession.restore(s),
    );
  }

  async save(session: MerchantSession, expectedVersion?: number): Promise<SaveOutcome> {
    const expected = expectedVersion ?? null;
    const result = this.db
      .prepare(
        `INSERT INTO merchant_sessions (token_hash, merchant_id, expires_at, created_at, version, data)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (token_hash) DO UPDATE SET
           merchant_id = excluded.merchant_id, expires_at = excluded.expires_at,
           version = excluded.version, data = excluded.data
         WHERE ? IS NULL OR merchant_sessions.version = ?`,
      )
      .run(
        session.tokenHash,
        session.merchantId,
        session.expiresAt.toISOString(),
        session.createdAt.toISOString(),
        session.version,
        encode(session.toSnapshot()),
        expected,
        expected,
      );
    return Number(result.changes) === 0 ? 'stale' : 'saved';
  }

  async deleteByTokenHash(tokenHash: string): Promise<void> {
    this.db.prepare('DELETE FROM merchant_sessions WHERE token_hash = ?').run(tokenHash);
  }

  async deleteByMerchantId(merchantId: MerchantId): Promise<void> {
    this.db.prepare('DELETE FROM merchant_sessions WHERE merchant_id = ?').run(merchantId);
  }

  async deleteExpired(now: Date): Promise<number> {
    const result = this.db
      .prepare('DELETE FROM merchant_sessions WHERE expires_at <= ?')
      .run(now.toISOString());
    return Number(result.changes);
  }
}

/** Fixed-window authentication attempts in the `auth_throttle` table (migration 10, #110). */
export class SqliteAuthAttemptStore implements AuthAttemptStore {
  constructor(private readonly db: DatabaseSync) {}

  async check(key: string, limit: AuthAttemptLimit, now: Date): Promise<AuthAttemptDecision> {
    const row = this.db.prepare('SELECT failures, expires_at FROM auth_throttle WHERE key = ?').get(key) as
      { failures: number; expires_at: string } | undefined;
    if (!row) return { allowed: true };
    const expiresAt = new Date(row.expires_at);
    if (expiresAt.getTime() <= now.getTime() || row.failures < limit.limit) return { allowed: true };
    return { allowed: false, retryAfterSeconds: retryAfterSeconds(expiresAt, now) };
  }

  /**
   * One SQL statement, so two API instances cannot lose an increment: the row is created on the
   * first failure, kept (failures + 1, same deadline) while the window is live, and restarted
   * after it ended. ISO timestamps compare correctly as text.
   */
  async registerFailure(key: string, limit: AuthAttemptLimit, now: Date): Promise<void> {
    const expiresAt = new Date(now.getTime() + limit.windowMs).toISOString();
    this.db
      .prepare(
        `INSERT INTO auth_throttle (key, failures, expires_at) VALUES (?, 1, ?)
         ON CONFLICT (key) DO UPDATE SET
           failures = CASE WHEN auth_throttle.expires_at <= ? THEN 1 ELSE auth_throttle.failures + 1 END,
           expires_at = CASE WHEN auth_throttle.expires_at <= ?
             THEN excluded.expires_at ELSE auth_throttle.expires_at END`,
      )
      .run(key, expiresAt, now.toISOString(), now.toISOString());
  }

  async clear(key: string): Promise<void> {
    this.db.prepare('DELETE FROM auth_throttle WHERE key = ?').run(key);
  }

  async deleteExpired(now: Date): Promise<number> {
    const result = this.db.prepare('DELETE FROM auth_throttle WHERE expires_at <= ?').run(now.toISOString());
    return Number(result.changes);
  }
}

/**
 * Reviewer store assignments (#336) in `reviewer_store_assignments`. The pair is the primary key,
 * so a store is never assigned twice to the same reviewer; `replace` runs in one transaction, so
 * a faulty write leaves the reviewer's previous set untouched.
 */
export class SqliteReviewerAssignmentRepository implements ReviewerAssignmentRepository {
  constructor(private readonly db: DatabaseSync) {}

  async storesOf(reviewerId: MerchantId): Promise<readonly StoreId[]> {
    const rows = this.db
      .prepare(
        'SELECT store_id FROM reviewer_store_assignments WHERE reviewer_account_id = ? ORDER BY store_id ASC',
      )
      .all(reviewerId) as { store_id: string }[];
    return rows.map((row) => storeId(row.store_id));
  }

  async reviewersOf(store: StoreId): Promise<readonly MerchantId[]> {
    const rows = this.db
      .prepare(
        'SELECT reviewer_account_id FROM reviewer_store_assignments WHERE store_id = ? ORDER BY reviewer_account_id ASC',
      )
      .all(store) as { reviewer_account_id: string }[];
    return rows.map((row) => merchantId(row.reviewer_account_id));
  }

  async replace(
    reviewerId: MerchantId,
    storeIds: readonly StoreId[],
    assignedBy: MerchantId,
    now: Date,
  ): Promise<void> {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM reviewer_store_assignments WHERE reviewer_account_id = ?').run(reviewerId);
      const insert = this.db.prepare(
        `INSERT INTO reviewer_store_assignments (reviewer_account_id, store_id, assigned_by, assigned_at)
         VALUES (?, ?, ?, ?)`,
      );
      for (const id of storeIds) insert.run(reviewerId, id, assignedBy, now.toISOString());
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async removeAll(reviewerId: MerchantId): Promise<void> {
    this.db.prepare('DELETE FROM reviewer_store_assignments WHERE reviewer_account_id = ?').run(reviewerId);
  }
}

/** All SQLite repositories over one database connection. */
export function sqliteRepositories(db: DatabaseSync): Repositories {
  return {
    catalog: new SqliteCatalogRepository(db),
    sessions: new SqliteSessionRepository(db),
    carts: new SqliteCartRepository(db),
    checkouts: new SqliteCheckoutRepository(db),
    receipts: new SqliteReceiptRepository(db),
    stores: new SqliteStoreRepository(db),
    auditChecks: new SqliteAuditCheckRepository(db),
    merchants: new SqliteMerchantRepository(db),
    merchantIdentities: new SqliteMerchantIdentityRepository(db),
    merchantSessions: new SqliteMerchantSessionRepository(db),
    reviewerAssignments: new SqliteReviewerAssignmentRepository(db),
    authAttempts: new SqliteAuthAttemptStore(db),
    metrics: new SqliteMetricsRepository(db),
    globalInvoices: new SqliteGlobalInvoiceRepository(db),
    jobLeases: new SqliteJobLease(db),
    providerEvents: new SqliteProviderEventStore(db),
  };
}

/**
 * Provider webhook deliveries in the `provider_events` table (migration 19, #222).
 *
 * Each method is one statement, so two API instances on the same database cannot both win the
 * same claim. The upsert re-claims a row only when it is still `processing` and its lease expired:
 * a completed delivery is never touched again, and a live claim stays a duplicate.
 */
export class SqliteProviderEventStore implements ProviderEventStore {
  constructor(private readonly db: DatabaseSync) {}

  async claim(identity: ProviderEventIdentity, now: Date, ttlMs: number): Promise<ProviderEventClaimResult> {
    const nowIso = now.toISOString();
    const result = this.db
      .prepare(
        `INSERT INTO provider_events (store_id, provider, event_id, status, claimed_at, expires_at)
         VALUES (?, ?, ?, 'processing', ?, ?)
         ON CONFLICT (store_id, provider, event_id) DO UPDATE SET
           status = 'processing', claimed_at = excluded.claimed_at, expires_at = excluded.expires_at
         WHERE provider_events.status = 'processing' AND provider_events.expires_at <= excluded.claimed_at`,
      )
      .run(
        identity.storeId,
        identity.provider,
        identity.eventId,
        nowIso,
        new Date(now.getTime() + ttlMs).toISOString(),
      );
    if (Number(result.changes) === 1) return { outcome: 'new' };
    // Nothing was written: say why, so an operator can tell "already handled" from "another
    // instance is processing it right now". A concurrent release can leave no row; that is also
    // reported as in-progress, and the caller's answer (do nothing) is the same either way.
    const row = this.db
      .prepare('SELECT status FROM provider_events WHERE store_id = ? AND provider = ? AND event_id = ?')
      .get(identity.storeId, identity.provider, identity.eventId) as { status: string } | undefined;
    return { outcome: 'duplicate', reason: row?.status === 'completed' ? 'completed' : 'in-progress' };
  }

  async release(identity: ProviderEventIdentity): Promise<void> {
    this.db
      .prepare(
        `DELETE FROM provider_events
         WHERE store_id = ? AND provider = ? AND event_id = ? AND status = 'processing'`,
      )
      .run(identity.storeId, identity.provider, identity.eventId);
  }

  async complete(identity: ProviderEventIdentity): Promise<void> {
    this.db
      .prepare(
        `UPDATE provider_events SET status = 'completed'
         WHERE store_id = ? AND provider = ? AND event_id = ? AND status = 'processing'`,
      )
      .run(identity.storeId, identity.provider, identity.eventId);
  }

  async deleteCompletedBefore(storeId: StoreId, before: Date, limit: number): Promise<number> {
    // Completed rows keep the claim instant they were claimed with, so `expires_at` dates the
    // delivery within the claim TTL. `processing` rows are never touched: an expired claim is
    // reusable by a provider retry, and a live one may still be settling a payment.
    const result = this.db
      .prepare(
        `DELETE FROM provider_events
         WHERE rowid IN (
           SELECT rowid FROM provider_events
           WHERE store_id = ? AND status = 'completed' AND expires_at <= ?
           ORDER BY expires_at
           LIMIT ?
         )`,
      )
      .run(storeId, before.toISOString(), limit);
    return Number(result.changes);
  }
}

export class SqliteStoreRepository implements StoreRepository {
  constructor(private readonly db: DatabaseSync) {}

  async findById(id: StoreId): Promise<Store | null> {
    return one(this.db.prepare('SELECT data FROM stores WHERE id = ?').get(id), (s: StoreSnapshot) =>
      Store.restore(s),
    );
  }

  async findByEntryCode(entryCode: string): Promise<Store | null> {
    return one(
      this.db.prepare('SELECT data FROM stores WHERE entry_code = ?').get(entryCode),
      (s: StoreSnapshot) => Store.restore(s),
    );
  }

  async findByApiKeyId(apiKeyId: string): Promise<Store | null> {
    return one(
      this.db.prepare('SELECT data FROM stores WHERE api_key_id = ?').get(apiKeyId),
      (s: StoreSnapshot) => Store.restore(s),
    );
  }

  async findByBankAccountId(bankAccountId: string): Promise<Store | null> {
    return one(
      this.db.prepare('SELECT data FROM stores WHERE bank_account_id = ?').get(bankAccountId),
      (s: StoreSnapshot) => Store.restore(s),
    );
  }

  async findByMerchantId(merchantId: MerchantId): Promise<readonly Store[]> {
    const rows = this.db
      .prepare('SELECT data FROM stores WHERE merchant_id = ? ORDER BY created_at ASC, id ASC')
      .all(merchantId) as { data: string }[];
    return rows.map((r) => Store.restore(decode<StoreSnapshot>(r.data)));
  }

  async list(): Promise<readonly Store[]> {
    const rows = this.db.prepare('SELECT data FROM stores ORDER BY created_at ASC').all() as {
      data: string;
    }[];
    return rows.map((r) => Store.restore(decode<StoreSnapshot>(r.data)));
  }

  async listActive(limit: number): Promise<readonly Store[]> {
    // Name and suspension live inside the store snapshot, not in their own columns, and the
    // directory has no pagination yet (#341): read, filter and sort in one pass, then cap.
    const rows = this.db.prepare('SELECT data FROM stores').all() as { data: string }[];
    return (
      rows
        .map((r) => Store.restore(decode<StoreSnapshot>(r.data)))
        // Suspended stores cannot charge (#341); archived ones left Al Tiro (#385).
        .filter((store) => !store.isSuspended && !store.isArchived)
        .sort((a, b) => a.name.localeCompare(b.name, 'es'))
        .slice(0, limit)
    );
  }

  async save(store: Store): Promise<void> {
    const apiKeyId = store.paymentAccount?.apiKeyId ?? null;
    if (apiKeyId !== null) {
      // Same answer as the in-memory adapter instead of a raw constraint error from the index.
      const owner = this.db.prepare('SELECT id FROM stores WHERE api_key_id = ?').get(apiKeyId) as
        { id: string } | undefined;
      if (owner && owner.id !== store.id) throw new ApiKeyInUseError(apiKeyId);
    }
    this.db
      .prepare(
        `INSERT INTO stores (id, entry_code, api_key_id, bank_account_id, merchant_id, created_at, data)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           entry_code = excluded.entry_code, api_key_id = excluded.api_key_id,
           bank_account_id = excluded.bank_account_id, merchant_id = excluded.merchant_id,
           data = excluded.data`,
      )
      .run(
        store.id,
        store.entryCode,
        store.paymentAccount?.apiKeyId ?? null,
        store.paymentAccount?.bankAccountId ?? null,
        store.merchantId,
        store.createdAt.toISOString(),
        encode(store.toSnapshot()),
      );
  }
}

export class SqliteAuditCheckRepository implements AuditCheckRepository {
  constructor(private readonly db: DatabaseSync) {}

  /**
   * One row per `(store_id, receipt_id)` (#307). The statement is atomic and the escalation is
   * encoded in the SQL: only a `matched` row may become `mismatch`, so a later `matched` (or a
   * repeated tap) never erases a found difference. `BEGIN IMMEDIATE` makes the "what did it do"
   * read consistent with the write across processes.
   */
  async upsert(check: AuditCheckRecord): Promise<AuditCheckUpsertResult> {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db
        .prepare('SELECT outcome FROM audit_checks WHERE store_id = ? AND receipt_id = ?')
        .get(check.storeId, check.receiptId) as { outcome: 'matched' | 'mismatch' } | undefined;
      const result = this.db
        .prepare(
          `INSERT INTO audit_checks
             (id, store_id, receipt_id, outcome, total_centavos, checked_at, reviewer_account_id,
              staff_token_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(store_id, receipt_id) DO UPDATE SET
             outcome = excluded.outcome,
             checked_at = excluded.checked_at,
             reviewer_account_id = excluded.reviewer_account_id
           WHERE audit_checks.outcome = 'matched' AND excluded.outcome = 'mismatch'`,
        )
        .run(
          check.id,
          check.storeId,
          check.receiptId,
          check.outcome,
          check.totalCentavos,
          check.checkedAt.toISOString(),
          check.reviewerAccountId ?? null,
          check.staffTokenId ?? null,
        );
      this.db.exec('COMMIT');
      if (existing === undefined) return 'created';
      return Number(result.changes) > 0 ? 'escalated' : 'unchanged';
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  async summary(storeId: StoreId, since: Date): Promise<{ checks: number; mismatches: number }> {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS checks, COALESCE(SUM(outcome = 'mismatch'), 0) AS mismatches
         FROM audit_checks WHERE store_id = ? AND checked_at >= ?`,
      )
      .get(storeId, since.toISOString()) as { checks: number; mismatches: number };
    return { checks: Number(row.checks), mismatches: Number(row.mismatches) };
  }

  /**
   * Newest first, scoped to one store. Rows whose amount could not be backfilled (a check whose
   * receipt is already gone) are skipped: without an amount they are not actionable evidence.
   * The `id` tiebreak keeps the order deterministic, matching the in-memory adapter.
   */
  async recent(
    storeId: StoreId,
    { since, limit, outcome }: RecentChecksQuery,
  ): Promise<readonly AuditCheckEvidence[]> {
    const rows = this.db
      .prepare(
        `SELECT receipt_id, total_centavos, outcome, checked_at
         FROM audit_checks
         WHERE store_id = ? AND checked_at >= ? AND total_centavos IS NOT NULL
           AND (? IS NULL OR outcome = ?)
         ORDER BY checked_at DESC, id DESC
         LIMIT ?`,
      )
      .all(storeId, since.toISOString(), outcome ?? null, outcome ?? null, limit) as {
      receipt_id: string;
      total_centavos: number;
      outcome: 'matched' | 'mismatch';
      checked_at: string;
    }[];
    return rows.map((row) => ({
      receiptId: row.receipt_id,
      totalCentavos: Number(row.total_centavos),
      outcome: row.outcome,
      checkedAt: new Date(row.checked_at),
    }));
  }

  async countByReviewer(
    reviewerAccountIds: readonly MerchantId[],
    since: Date,
  ): Promise<ReadonlyMap<MerchantId, number>> {
    const counts = new Map<MerchantId, number>(reviewerAccountIds.map((id) => [id, 0]));
    if (reviewerAccountIds.length === 0) return counts;
    const placeholders = reviewerAccountIds.map(() => '?').join(', ');
    const rows = this.db
      .prepare(
        `SELECT reviewer_account_id AS reviewer, COUNT(*) AS checks
         FROM audit_checks
         WHERE reviewer_account_id IN (${placeholders}) AND checked_at >= ?
         GROUP BY reviewer_account_id`,
      )
      .all(...reviewerAccountIds, since.toISOString()) as { reviewer: MerchantId; checks: number }[];
    for (const row of rows) counts.set(row.reviewer, Number(row.checks));
    return counts;
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const result = this.db.prepare('DELETE FROM audit_checks WHERE checked_at < ?').run(cutoff.toISOString());
    return Number(result.changes);
  }
}
