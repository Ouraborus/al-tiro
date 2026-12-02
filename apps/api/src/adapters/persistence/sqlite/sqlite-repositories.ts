import type { DatabaseSync } from 'node:sqlite';
import {
  Cart,
  Checkout,
  Receipt,
  ShoppingSession,
  Store,
  err,
  ok,
  type Barcode,
  type CartId,
  type CartSnapshot,
  type CheckoutId,
  type CheckoutSnapshot,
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
  ApiKeyInUseError,
  type StoreRepository,
} from '../../../application/ports/repositories/store-repository.js';
import type {
  AuditCheckRecord,
  AuditCheckRepository,
} from '../../../application/ports/repositories/audit-check-repository.js';
import type {
  CartRepository,
  CatalogRepository,
  CatalogSaveError,
  CheckoutRepository,
  ReceiptRepository,
  Repositories,
  SessionRepository,
} from '../../../application/ports/repositories/index.js';
import { decode, encode } from './json-codec.js';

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

  async findByBarcode(storeId: StoreId, barcode: Barcode): Promise<Product | null> {
    const row = this.db
      .prepare('SELECT data FROM products WHERE store_id = ? AND barcode = ?')
      .get(storeId, barcode.value);
    return one(row, (p: Product) => p);
  }

  async findByItemCode(storeId: StoreId, itemCode: string): Promise<Product | null> {
    const row = this.db
      .prepare('SELECT data FROM products WHERE store_id = ? AND item_code = ?')
      .get(storeId, itemCode);
    return one(row, (p: Product) => p);
  }

  async listByStore(storeId: StoreId): Promise<readonly Product[]> {
    const rows = this.db.prepare('SELECT data FROM products WHERE store_id = ?').all(storeId) as {
      data: string;
    }[];
    return rows.map((r) => decode<Product>(r.data)).sort((a, b) => a.name.localeCompare(b.name, 'es-MX'));
  }

  async save(product: Product): Promise<Result<void, CatalogSaveError>> {
    const itemCode = product.pricing.kind === 'weighted' ? product.pricing.itemCode : null;
    try {
      this.db
        .prepare(
          `INSERT INTO products (id, store_id, name, barcode, item_code, data) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (id) DO UPDATE SET store_id = excluded.store_id, name = excluded.name,
             barcode = excluded.barcode, item_code = excluded.item_code, data = excluded.data`,
        )
        .run(
          product.id,
          product.storeId,
          product.name,
          product.barcode?.value ?? null,
          itemCode,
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

  async save(session: ShoppingSession): Promise<void> {
    this.db
      .prepare(
        'INSERT INTO sessions (id, store_id, data) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data',
      )
      .run(session.id, session.storeId, encode(session.toSnapshot()));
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

  async save(cart: Cart): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO carts (id, store_id, session_id, data) VALUES (?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET data = excluded.data`,
      )
      .run(cart.id, cart.storeId, cart.sessionId, encode(cart.toSnapshot()));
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

  /** The deadline lives inside the snapshot, so the window is applied after decoding. */
  async listExpiredSince(since: Date): Promise<readonly Checkout[]> {
    const rows = this.db
      .prepare("SELECT data FROM checkouts WHERE status = 'expired' ORDER BY created_at ASC")
      .all() as { data: string }[];
    return rows
      .map((r) => Checkout.restore(decode<CheckoutSnapshot>(r.data)))
      .filter((c) => (c.paymentRequest?.expiresAt.getTime() ?? 0) >= since.getTime());
  }

  async save(checkout: Checkout): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO checkouts (id, store_id, session_id, created_at, payment_request_id, status, data)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET payment_request_id = excluded.payment_request_id,
           status = excluded.status, data = excluded.data`,
      )
      .run(
        checkout.id,
        checkout.storeId,
        checkout.sessionId,
        checkout.createdAt.toISOString(),
        checkout.paymentRequest?.id ?? null,
        checkout.status,
        encode(checkout.toSnapshot()),
      );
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

  async save(receipt: Receipt): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO receipts (id, store_id, checkout_id, data) VALUES (?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET data = excluded.data`,
      )
      .run(receipt.id, receipt.storeId, receipt.checkoutId, encode(receipt.toSnapshot()));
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
  };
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

  async list(): Promise<readonly Store[]> {
    const rows = this.db.prepare('SELECT data FROM stores ORDER BY created_at ASC').all() as {
      data: string;
    }[];
    return rows.map((r) => Store.restore(decode<StoreSnapshot>(r.data)));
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
        `INSERT INTO stores (id, entry_code, api_key_id, created_at, data) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET
           entry_code = excluded.entry_code, api_key_id = excluded.api_key_id, data = excluded.data`,
      )
      .run(
        store.id,
        store.entryCode,
        store.paymentAccount?.apiKeyId ?? null,
        store.createdAt.toISOString(),
        encode(store.toSnapshot()),
      );
  }
}

export class SqliteAuditCheckRepository implements AuditCheckRepository {
  constructor(private readonly db: DatabaseSync) {}

  async record(check: AuditCheckRecord): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO audit_checks (id, store_id, receipt_id, outcome, checked_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(check.id, check.storeId, check.receiptId, check.outcome, check.checkedAt.toISOString());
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
}
