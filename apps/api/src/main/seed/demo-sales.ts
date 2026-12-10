import {
  Checkout,
  DEFAULT_RECEIPT_TTL_MS,
  DEFAULT_TIME_ZONE,
  Merchant,
  Money,
  Receipt,
  Store,
  cartId,
  checkoutId,
  merchantId,
  localDate,
  localMidnight,
  normalizeMerchantEmail,
  paymentRequestId,
  productId,
  receiptId,
  sessionId,
  type CartLine,
  type Clock,
  type AccountRole,
  type MerchantId,
  type MerchantPassword,
  type StoreId,
} from '@al-tiro/domain';
import type { PasswordHasher } from '../../application/ports/password-hasher.js';
import type { Repositories } from '../../application/ports/repositories/index.js';
import { DEMO_STORE } from '../demo-store.js';

/**
 * TEST / DEMO DATA ONLY (#108). This module loads a deterministic week of demonstration sales,
 * receipts and exit checks into the fictional `store-demo`, so a judge who signs in and opens
 * `/panel` sees a populated dashboard instead of zeros. Everything here is invented for the demo:
 * it is not a claim about real usage and must never be counted as impact evidence.
 *
 * The data goes through the same repositories the real flow uses (never raw SQL), so
 * `GET /v1/merchant/metrics` reconciles: the seeded receipts are exactly the seeded paid
 * checkouts. The demo merchant owns only the demo store; a merchant's own store is never touched
 * (see the guard in `seedDemoSales`). The flag is off by default and the public demo opts in.
 *
 * It is a **rolling window** (#293): every run plans the last seven local days ending today, drops
 * the sales whose time has not come yet, and inserts only the ones the database does not hold.
 * Ids are keyed by the sale's local calendar date and slot (`demo-sales-<YYYY-MM-DD>-<slot>`), so a
 * database that outlives its first week gets an empty dashboard fixed at boot or on the next
 * maintenance pass, and a rerun never duplicates a row or writes one dated in the future.
 */

/** The fictional merchant that owns the demo store, so a judge can sign in and open `/panel`. */
export const DEMO_MERCHANT_ID: MerchantId = merchantId('merchant-demo');
/** Published demonstration credential (docs/OPERATIONS.md, README): a demo account, no real data. */
export const DEMO_MERCHANT_EMAIL = 'demo@al-tiro.mx';
export const DEMO_MERCHANT_NAME = 'Comercio de demostración';
export const DEMO_MERCHANT_PASSWORD = 'al-tiro-demo';
/** The seeded store itself; it is the `demo` fixture the landing page already offers. */
export const DEMO_SALES_STORE_ID: StoreId = DEMO_STORE.id;

/** Published demonstration password shared by every seeded account (docs/OPERATIONS.md). */
export const DEMO_ACCOUNT_PASSWORD = DEMO_MERCHANT_PASSWORD;

/**
 * The four demonstrations of the four roles (ADR-0020), so a judge can sign in once per role and
 * see the UI each one gets. They own no real data: the seller is the fictional demo merchant,
 * the reviewer points at the fictional demo store, and the buyer and admin exist only to walk
 * their screens. Nothing here overwrites an account with a real email.
 */
export interface DemoAccount {
  readonly id: MerchantId;
  readonly name: string;
  readonly email: string;
  readonly role: AccountRole;
  /** The seller who employs a reviewer (#336): the demo seller for the demo reviewer. */
  readonly employerId?: MerchantId;
  /** The stores a reviewer may verify in (#336). */
  readonly storeIds?: readonly StoreId[];
}

export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  {
    id: DEMO_MERCHANT_ID,
    name: DEMO_MERCHANT_NAME,
    email: DEMO_MERCHANT_EMAIL,
    role: 'seller',
  },
  {
    id: merchantId('merchant-demo-buyer'),
    name: 'Compradora de demostración',
    email: 'comprador@al-tiro.mx',
    role: 'buyer',
  },
  {
    id: merchantId('merchant-demo-reviewer'),
    name: 'Revisor de demostración',
    email: 'revisor@al-tiro.mx',
    role: 'reviewer',
    employerId: DEMO_MERCHANT_ID,
    storeIds: [DEMO_SALES_STORE_ID],
  },
  {
    id: merchantId('merchant-demo-admin'),
    name: 'Administración de demostración',
    email: 'admin@al-tiro.mx',
    role: 'admin',
  },
];

const SEED_PREFIX = 'demo-sales';
const MINUTE_MS = 60 * 1000;
/** How long before the payment the shopper opened the checkout. */
const CHECKOUT_LEAD_MS = 6 * MINUTE_MS;
/** How long the exit check happened after the sale. */
const CHECK_AFTER_SALE_MS = 12 * MINUTE_MS;
/**
 * How many of the window's recorded checks the seed reads to recognise its own. A rolling week
 * has at most seven; the rest of the limit only keeps a store with real checks from crowding the
 * lookup out of the newest page.
 */
const SEEDED_CHECK_LOOKUP_LIMIT = 1_000;

/**
 * The fictional mini-catalog the seeded baskets use. The prices are demo assumptions, not a
 * retailer's; they only make the receipts readable when staff verify one of them.
 */
const PRODUCTS = {
  milk: { name: 'Leche entera 1 L', priceCentavos: 2_650 },
  bread: { name: 'Pan de caja 680 g', priceCentavos: 4_290 },
  eggs: { name: 'Huevo blanco 12 piezas', priceCentavos: 3_890 },
  tomato: { name: 'Jitomate saladet 1 kg', priceCentavos: 2_990 },
  tortillas: { name: 'Tortillas de maíz 1 kg', priceCentavos: 2_400 },
  soap: { name: 'Jabón de tocador 3 piezas', priceCentavos: 3_550 },
  water: { name: 'Agua purificada 1.5 L', priceCentavos: 1_500 },
  coffee: { name: 'Café soluble 200 g', priceCentavos: 8_950 },
  beans: { name: 'Frijol negro 900 g', priceCentavos: 3_450 },
  yogurt: { name: 'Yogurt natural 1 kg', priceCentavos: 4_200 },
} as const;

type ProductKey = keyof typeof PRODUCTS;
type BasketLine = readonly [ProductKey, number];

const BASKETS = {
  desayuno: [
    ['milk', 1],
    ['bread', 1],
  ],
  despensa: [
    ['beans', 1],
    ['tortillas', 1],
    ['eggs', 1],
  ],
  comida: [
    ['tomato', 1],
    ['tortillas', 1],
    ['water', 2],
  ],
  antojo: [
    ['coffee', 1],
    ['yogurt', 1],
  ],
  limpieza: [
    ['soap', 1],
    ['water', 1],
  ],
  cena: [
    ['eggs', 1],
    ['milk', 1],
    ['bread', 1],
  ],
} as const satisfies Readonly<Record<string, readonly BasketLine[]>>;

type BasketKey = keyof typeof BASKETS;

interface SalesSlot {
  readonly hour: number;
  readonly minute: number;
  readonly basket: BasketKey;
}

const slot = (hour: number, minute: number, basket: BasketKey): SalesSlot => ({ hour, minute, basket });

/**
 * One local week (oldest first, 7 days) ending on the day of the injected clock: a small
 * neighbourhood store's shape, with quiet mornings and peaks around lunch and after work.
 * Deterministic by construction: fixed hours, minutes and baskets, no randomness.
 */
const WEEK: readonly (readonly SalesSlot[])[] = [
  [slot(9, 10, 'desayuno'), slot(12, 40, 'comida'), slot(17, 5, 'antojo'), slot(19, 30, 'cena')],
  [slot(8, 45, 'desayuno'), slot(11, 20, 'despensa'), slot(14, 15, 'comida'), slot(18, 50, 'cena')],
  [slot(9, 25, 'desayuno'), slot(13, 5, 'comida'), slot(16, 40, 'limpieza'), slot(20, 10, 'antojo')],
  [slot(8, 30, 'desayuno'), slot(12, 15, 'despensa'), slot(15, 35, 'comida'), slot(19, 45, 'cena')],
  [slot(9, 5, 'desayuno'), slot(11, 55, 'limpieza'), slot(14, 25, 'comida'), slot(18, 20, 'antojo')],
  [slot(8, 50, 'desayuno'), slot(12, 30, 'despensa'), slot(16, 10, 'comida'), slot(20, 5, 'cena')],
  [slot(10, 10, 'desayuno'), slot(13, 20, 'comida'), slot(17, 40, 'antojo'), slot(19, 15, 'cena')],
];

/** A sale's exit check; `matched` is the common case, `mismatch` proves both outcomes exist. */
interface CheckSlot {
  readonly day: number;
  readonly outcome: 'matched' | 'mismatch';
}

const CHECKS: readonly CheckSlot[] = [
  { day: 0, outcome: 'matched' },
  { day: 1, outcome: 'mismatch' },
  { day: 2, outcome: 'matched' },
  { day: 3, outcome: 'matched' },
  { day: 4, outcome: 'mismatch' },
  { day: 5, outcome: 'matched' },
  { day: 6, outcome: 'matched' },
];

/** One demonstration sale, due at `paidAt`, with the slot that identifies it inside its day. */
interface PlannedSale {
  /** Local calendar date of the sale in the store's zone, `YYYY-MM-DD` (#293). */
  readonly dateKey: string;
  /** Position inside that day's four demonstration slots. */
  readonly slot: number;
  readonly lines: readonly CartLine[];
  readonly totalCentavos: number;
  readonly paidAt: Date;
}

/** The exit check a day performs on its second sale; its id is keyed like the sale's (#293). */
interface PlannedCheck {
  readonly dateKey: string;
  readonly slot: number;
  readonly outcome: 'matched' | 'mismatch';
  readonly receiptId: string;
  readonly totalCentavos: number;
  readonly checkedAt: Date;
}

/**
 * The instant of a local America/Mexico_City wall-clock time, `daysAgo` days before `now`. The
 * demo store is in Mexico City (#146); the domain table gives its exact local midnight, so this
 * does not depend on the metrics service or on any other store's zone.
 */
export function demoLocalInstant(now: Date, daysAgo: number, hour: number, minute: number): Date {
  const { year, monthIndex, day } = localDate(DEFAULT_TIME_ZONE, now);
  const midnight = localMidnight(DEFAULT_TIME_ZONE, year, monthIndex, day - daysAgo);
  return new Date(midnight.getTime() + (hour * 60 + minute) * MINUTE_MS);
}

/**
 * The local calendar date `daysAgo` days before `now`, as `YYYY-MM-DD`. It is the key every
 * seeded id is built from, so the row for 4 December 2026 always has the same id (#293).
 */
export function demoLocalDateKey(now: Date, daysAgo: number): string {
  const local = localDate(DEFAULT_TIME_ZONE, demoLocalInstant(now, daysAgo, 0, 0));
  return `${local.year}-${String(local.monthIndex + 1).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;
}

const productIdFor = (key: ProductKey) => productId(`${SEED_PREFIX}-${key}`);

/**
 * The deterministic rolling week of sales relative to the injected clock: the last seven local
 * days ending today, oldest first, without any sale dated after `now` (#293). Exported for tests.
 */
export function plannedDemoSales(now: Date): readonly PlannedSale[] {
  const sales: PlannedSale[] = [];
  WEEK.forEach((day, dayIndex) => {
    const daysAgo = WEEK.length - 1 - dayIndex;
    const dateKey = demoLocalDateKey(now, daysAgo);
    day.forEach((entry, slot) => {
      const paidAt = demoLocalInstant(now, daysAgo, entry.hour, entry.minute);
      // A sale that has not happened yet is not part of the demonstration week: `/panel` would
      // otherwise show sales from the future (#293). The remaining slots appear later in the day.
      if (paidAt.getTime() > now.getTime()) return;
      const lines: CartLine[] = BASKETS[entry.basket].map(([key, quantity], lineIndex) => {
        const product = PRODUCTS[key];
        return {
          kind: 'unit',
          key: `${demoSaleId(dateKey, slot)}-line-${lineIndex}`,
          productId: productIdFor(key),
          name: product.name,
          unitPrice: Money.of(product.priceCentavos),
          quantity,
          total: Money.of(product.priceCentavos * quantity),
        };
      });
      const totalCentavos = lines.reduce((sum, line) => sum + line.total.centavos, 0);
      sales.push({ dateKey, slot, lines, totalCentavos, paidAt });
    });
  });
  return sales;
}

/**
 * One exit check per day of the rolling week, on that day's second sale, filtered exactly like the
 * sales: an exit check dated after `now` is not seeded either (#293).
 */
function plannedDemoChecks(now: Date): readonly PlannedCheck[] {
  const sales = plannedDemoSales(now);
  return CHECKS.flatMap((check) => {
    const daysAgo = WEEK.length - 1 - check.day;
    const dateKey = demoLocalDateKey(now, daysAgo);
    const sale = sales.find(
      (candidate) => candidate.dateKey === dateKey && candidate.slot === CHECK_SALE_SLOT,
    );
    if (sale === undefined) return [];
    const checkedAt = new Date(sale.paidAt.getTime() + CHECK_AFTER_SALE_MS);
    if (checkedAt.getTime() > now.getTime()) return [];
    return [
      {
        dateKey,
        slot: sale.slot,
        outcome: check.outcome,
        receiptId: demoSaleReceiptId(dateKey, sale.slot),
        totalCentavos: sale.totalCentavos,
        checkedAt,
      },
    ];
  });
}

/** The day's second demonstration sale is the one the exit check certifies. */
const CHECK_SALE_SLOT = 1;

/**
 * The id base of a seeded sale: its local calendar date plus its slot inside that day (#293).
 * Every row the seed writes derives its id from this, so a rerun finds it and a new day never
 * collides with a previous one.
 */
const demoSaleId = (dateKey: string, slot: number): string => `${SEED_PREFIX}-${dateKey}-${slot}`;
const demoSaleCheckoutId = (dateKey: string, slot: number) =>
  checkoutId(`${demoSaleId(dateKey, slot)}-checkout`);
const demoSaleReceiptId = (dateKey: string, slot: number) =>
  receiptId(`${demoSaleId(dateKey, slot)}-receipt`);
const seedSessionId = (dateKey: string, slot: number) => sessionId(`${demoSaleId(dateKey, slot)}-session`);
const seedCartId = (dateKey: string, slot: number) => cartId(`${demoSaleId(dateKey, slot)}-cart`);
const seedPaymentRequestId = (dateKey: string, slot: number) =>
  paymentRequestId(`${demoSaleId(dateKey, slot)}-pay`);
const seedCheckId = (dateKey: string, slot: number) => `${demoSaleId(dateKey, slot)}-check`;

function plannedCheckout(sale: PlannedSale, storeId: StoreId): Checkout {
  const request = {
    id: seedPaymentRequestId(sale.dateKey, sale.slot),
    expiresAt: new Date(sale.paidAt.getTime() + 5 * MINUTE_MS),
    channel: 'push' as const,
    link: null,
    qrPayload: null,
  };
  return Checkout.restore({
    id: demoSaleCheckoutId(sale.dateKey, sale.slot),
    storeId,
    sessionId: seedSessionId(sale.dateKey, sale.slot),
    cartId: seedCartId(sale.dateKey, sale.slot),
    lines: sale.lines,
    amount: Money.of(sale.totalCentavos),
    createdAt: new Date(sale.paidAt.getTime() - CHECKOUT_LEAD_MS),
    status: 'paid',
    paymentRequest: request,
    payment: {
      paymentRequestId: request.id,
      amount: Money.of(sale.totalCentavos),
      reference: `${demoSaleId(sale.dateKey, sale.slot)}-ref`,
      paidAt: sale.paidAt,
    },
    failureReason: null,
    needsReview: null,
    version: 0,
  });
}

function plannedReceipt(sale: PlannedSale, checkout: Checkout): Receipt {
  return Receipt.restore({
    id: demoSaleReceiptId(sale.dateKey, sale.slot),
    storeId: checkout.storeId,
    checkoutId: checkout.id,
    lines: sale.lines,
    total: Money.of(sale.totalCentavos),
    paymentReference: checkout.payment?.reference ?? null,
    issuedAt: sale.paidAt,
    expiresAt: new Date(sale.paidAt.getTime() + DEFAULT_RECEIPT_TTL_MS),
    verificationCount: 0,
    firstVerifiedAt: null,
    version: 0,
  });
}

export interface DemoSalesSeedDependencies {
  readonly repos: Repositories;
  readonly passwords: PasswordHasher;
  readonly clock: Clock;
  /**
   * Seed the published demo admin too. Only with `ADAPTERS=fake` (local development and E2E):
   * a deployment never gets an admin with a public password, the real one is provisioned with the
   * admin command (#359).
   */
  readonly includeAdmin?: boolean;
}

/**
 * Why a seed run touched no rows at all. Each guard leaves everything as it was instead of
 * overwriting a real account or store:
 * - `store-missing`: the demo fixture was not seeded first (a programming error in boot order).
 * - `store-owned`: `store-demo` belongs to another merchant (never steal a real tenant).
 * - `email-taken`: a real account already uses the published demo email.
 */
export type DemoSalesSeedSkip = 'store-missing' | 'store-owned' | 'email-taken';

export interface DemoSalesSeedResult {
  readonly merchantId: MerchantId;
  readonly storeId: StoreId;
  /** Rows written by this run: a rerun over an up-to-date database writes 0 and writes nothing. */
  readonly receipts: number;
  readonly checks: number;
  /** `null` when the run passed its guards; the reason when it stopped before writing anything. */
  readonly skipped: DemoSalesSeedSkip | null;
}

/**
 * Refreshes the demonstration week: creates the published demo merchant if it is missing, links
 * `store-demo` to it and inserts the sales, receipts and exit checks the database does not hold
 * yet. It is safe to run at boot and on every maintenance pass (#293): the rolling window only
 * adds rows dated at or before the injected clock, so a durable database gains each new day's
 * sales and each remaining slot of today instead of freezing the week of its first boot.
 */
export async function seedDemoSales(deps: DemoSalesSeedDependencies): Promise<DemoSalesSeedResult> {
  const { repos } = deps;
  const store = await repos.stores.findById(DEMO_SALES_STORE_ID);
  if (store === null) {
    return {
      merchantId: DEMO_MERCHANT_ID,
      storeId: DEMO_SALES_STORE_ID,
      receipts: 0,
      checks: 0,
      skipped: 'store-missing',
    };
  }
  if (store.merchantId !== null && store.merchantId !== DEMO_MERCHANT_ID) {
    return {
      merchantId: DEMO_MERCHANT_ID,
      storeId: DEMO_SALES_STORE_ID,
      receipts: 0,
      checks: 0,
      skipped: 'store-owned',
    };
  }

  const merchant = await ensureDemoMerchant(deps);
  if (merchant === 'email-taken') {
    return {
      merchantId: DEMO_MERCHANT_ID,
      storeId: DEMO_SALES_STORE_ID,
      receipts: 0,
      checks: 0,
      skipped: 'email-taken',
    };
  }
  await markDemoStore(repos, store);
  await ensureDemoAccounts(deps);

  const now = deps.clock.now();
  const sales = plannedDemoSales(now);
  let receipts = 0;
  for (const sale of sales) {
    const existing = await repos.receipts.findById(demoSaleReceiptId(sale.dateKey, sale.slot));
    // Insert missing, never overwrite: an id that is already stored belongs to an earlier run.
    if (existing !== null) continue;
    const checkout = plannedCheckout(sale, DEMO_SALES_STORE_ID);
    // A crash between the two writes can leave the checkout of a sale without its receipt.
    if ((await repos.checkouts.findById(checkout.id)) === null) {
      const saved = await repos.checkouts.save(checkout);
      if (!saved.saved && saved.refusal !== 'paid-is-terminal') {
        throw new Error(`Demo sales: checkout ${checkout.id} not saved (${saved.refusal})`);
      }
    }
    const result = await repos.receipts.save(plannedReceipt(sale, checkout));
    if (result !== 'saved') throw new Error(`Demo sales: receipt for ${checkout.id} not saved (${result})`);
    receipts += 1;
  }

  const checks = await seedAuditChecks(repos, plannedDemoChecks(now), now);
  return {
    merchantId: DEMO_MERCHANT_ID,
    storeId: DEMO_SALES_STORE_ID,
    receipts,
    checks,
    skipped: null,
  };
}

/**
 * Creates the buyer, reviewer and admin demonstrations if they are missing. The seller is the
 * demo merchant `ensureDemoMerchant` already creates. Idempotent by id: a durable database keeps
 * the accounts it has, and an email that belongs to a real account is never touched.
 *
 * The reviewer is staff of the demo seller and verifies at `store-demo` through an assignment
 * (#336), so it has no store on the account.
 */
async function ensureDemoAccounts(deps: DemoSalesSeedDependencies): Promise<void> {
  for (const account of DEMO_ACCOUNTS) {
    if (account.role === 'seller') continue;
    if (account.role === 'admin' && deps.includeAdmin !== true) continue;
    let stored = await deps.repos.merchants.findById(account.id);
    if (stored === null) {
      const email = normalizeMerchantEmail(account.email);
      if ((await deps.repos.merchants.findByEmail(email)) !== null) continue;
      const password: MerchantPassword = await deps.passwords.hash(DEMO_ACCOUNT_PASSWORD);
      const created = Merchant.register({
        id: account.id,
        name: account.name,
        email,
        password,
        role: account.role,
        ...(account.employerId === undefined ? {} : { employerId: account.employerId }),
        now: deps.clock.now(),
      });
      if (!created.ok) throw new Error(`Demo sales: demo account is invalid (${created.error})`);
      await deps.repos.merchants.save(created.value);
      stored = created.value;
    }
    if (account.role === 'reviewer' && account.storeIds !== undefined) {
      const current = await deps.repos.reviewerAssignments.storesOf(stored.id);
      const unchanged =
        current.length === account.storeIds.length &&
        account.storeIds.every((store) => current.includes(store));
      if (!unchanged) {
        await deps.repos.reviewerAssignments.replace(
          stored.id,
          account.storeIds,
          account.employerId ?? DEMO_MERCHANT_ID,
          deps.clock.now(),
        );
      }
    }
  }
}

async function ensureDemoMerchant(deps: DemoSalesSeedDependencies): Promise<Merchant | DemoSalesSeedSkip> {
  const { repos } = deps;
  const byId = await repos.merchants.findById(DEMO_MERCHANT_ID);
  if (byId !== null) return byId;

  const email = normalizeMerchantEmail(DEMO_MERCHANT_EMAIL);
  // A real account with the published address is never overwritten; the caller logs and stops.
  if ((await repos.merchants.findByEmail(email)) !== null) return 'email-taken';

  const password: MerchantPassword = await deps.passwords.hash(DEMO_MERCHANT_PASSWORD);
  const merchant = Merchant.register({
    id: DEMO_MERCHANT_ID,
    name: DEMO_MERCHANT_NAME,
    email,
    password,
    role: 'seller',
    now: deps.clock.now(),
  });
  if (!merchant.ok) throw new Error(`Demo sales: demo merchant is invalid (${merchant.error})`);
  await repos.merchants.save(merchant.value);
  return merchant.value;
}

/** Links the demo store to the demo merchant and flags it as demonstration data (#108). */
async function markDemoStore(repos: Repositories, store: Store): Promise<void> {
  const snapshot = store.toSnapshot();
  if (
    snapshot.merchantId === DEMO_MERCHANT_ID &&
    snapshot.demoData === true &&
    snapshot.paymentMode === 'demo'
  ) {
    return;
  }
  await repos.stores.save(
    Store.restore({
      ...snapshot,
      merchantId: DEMO_MERCHANT_ID,
      // The seeded store is never live: it has no pey credentials and must not charge real money.
      paymentMode: 'demo',
      paymentAccount: null,
      demoData: true,
    }),
  );
}

/**
 * Records the exit checks of the rolling week that are missing. Checks are append-only and the
 * audit-check port has no id lookup, so the seed reads this window's already-recorded evidence by
 * receipt id (one check per day at most: seven rows) and skips the ones it finds. The high limit
 * only guards the lookup; the seeded checks are the only ones keyed like the week.
 */
async function seedAuditChecks(
  repos: Repositories,
  checks: readonly PlannedCheck[],
  now: Date,
): Promise<number> {
  if (checks.length === 0) return 0;
  const windowStart = demoLocalInstant(now, WEEK.length - 1, 0, 0);
  const recorded = new Set(
    (
      await repos.auditChecks.recent(DEMO_SALES_STORE_ID, {
        since: windowStart,
        limit: SEEDED_CHECK_LOOKUP_LIMIT,
      })
    ).map((check) => check.receiptId),
  );
  let written = 0;
  for (const check of checks) {
    if (recorded.has(check.receiptId)) continue;
    // Upsert (#307): a real check already recorded on the same receipt is never overwritten.
    await repos.auditChecks.upsert({
      id: seedCheckId(check.dateKey, check.slot),
      storeId: DEMO_SALES_STORE_ID,
      receiptId: check.receiptId,
      outcome: check.outcome,
      // The evidence list shows the amount (#85); the seed keeps it consistent with the receipt.
      totalCentavos: check.totalCentavos,
      checkedAt: check.checkedAt,
      staffTokenId: null,
    });
    written += 1;
  }
  return written;
}
