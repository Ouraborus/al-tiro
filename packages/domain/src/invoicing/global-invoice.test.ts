import { DEMO_STORE, OTHER_STORE } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import type { CartLine } from '../cart/cart.js';
import type { IvaTreatment, TaxProfile } from './tax-profile.js';
import { Money } from '../money/money.js';
import { Receipt } from '../receipt/receipt.js';
import {
  checkoutId,
  productId,
  receiptId,
  type ProductId,
  type ReceiptId,
  type StoreId,
} from '../shared/ids.js';
import { buildGlobalInvoice, globalInvoiceReceipts, productsWithoutTaxData } from './global-invoice.js';
import { globalPeriodContaining } from './global-period.js';

const day = globalPeriodContaining(new Date('2026-12-02T18:00:00.000Z'), 'daily');
const inDay = (minutes: number) => new Date(day.start.getTime() + minutes * 60_000);

const TAX: Record<string, TaxProfile> = {
  soda: { productKey: '50202306', unitKey: 'H87', iva: 'rate-16' },
  tortilla: { productKey: '50221200', unitKey: 'KGM', iva: 'rate-0' },
  book: { productKey: '55101500', unitKey: 'H87', iva: 'exempt' },
  stamp: { productKey: '44121500', unitKey: 'H87', iva: 'none' },
};
const taxFor = (id: ProductId) => TAX[id];

const line = (product: string, centavos: number, index = 0): CartLine => ({
  kind: 'unit',
  key: `${product}-${index}`,
  productId: productId(product),
  name: product,
  unitPrice: Money.of(centavos),
  quantity: 1,
  total: Money.of(centavos),
});

const receipt = (
  id: string,
  lines: CartLine[],
  issuedAt: Date = inDay(60),
  store: StoreId = DEMO_STORE,
): Receipt =>
  Receipt.restore({
    id: receiptId(id),
    storeId: store,
    checkoutId: checkoutId(`c-${id}`),
    lines,
    total: Money.sum(lines.map((l) => l.total)),
    paymentReference: `SPEI-${id}`,
    issuedAt,
    expiresAt: new Date(issuedAt.getTime() + 30 * 60_000),
    verificationCount: 0,
    firstVerifiedAt: null,
  });

const none = () => false;

const build = (receipts: Receipt[], invoiced: readonly string[] = []) =>
  buildGlobalInvoice({
    storeId: DEMO_STORE,
    period: day,
    receipts,
    isNominativelyInvoiced: (id: ReceiptId) => invoiced.includes(id),
    taxFor,
  });

const value = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe('buildGlobalInvoice', () => {
  it('covers exactly the receipts of the store and period that have no nominative CFDI', () => {
    const receipts = [
      receipt('r-1', [line('soda', 2_500)], inDay(10)),
      receipt('r-2', [line('soda', 1_800)], inDay(20)),
      receipt('r-3', [line('soda', 4_000)], inDay(30)),
      receipt('r-other-store', [line('soda', 900)], inDay(40), OTHER_STORE),
      receipt('r-before', [line('soda', 900)], new Date(day.start.getTime() - 1)),
      receipt('r-after', [line('soda', 900)], day.end),
    ];
    const draft = value(build(receipts, ['r-2']));
    expect(draft.receiptIds).toEqual(['r-1', 'r-3']);
    expect(draft.gross.centavos).toBe(6_500);
    expect(draft.storeId).toBe(DEMO_STORE);
    expect(draft.period.key).toBe(day.key);
  });

  it('includes a receipt issued exactly at the period start', () => {
    expect(value(build([receipt('r-1', [line('soda', 100)], day.start)])).receiptIds).toEqual(['r-1']);
  });

  it('orders receipts by issue time, then id, whatever the input order', () => {
    const receipts = [
      receipt('r-b', [line('soda', 100)], inDay(5)),
      receipt('r-c', [line('soda', 100)], inDay(1)),
      receipt('r-a', [line('soda', 100)], inDay(5)),
    ];
    expect(value(build(receipts)).receiptIds).toEqual(['r-c', 'r-a', 'r-b']);
    expect(value(build([...receipts].reverse()))).toEqual(value(build(receipts)));
  });

  it('makes one concept per receipt and IVA treatment, in a fixed order', () => {
    const draft = value(
      build([
        receipt('r-1', [
          line('tortilla', 2_200),
          line('soda', 1_160, 1),
          line('soda', 2_320, 2),
          line('book', 30_000),
        ]),
        receipt('r-2', [line('stamp', 1_500)], inDay(90)),
      ]),
    );
    const summary = draft.concepts.map((c) => [c.receiptId, c.iva, c.gross.centavos] as const);
    expect(summary).toEqual([
      ['r-1', 'rate-16', 3_480],
      ['r-1', 'rate-0', 2_200],
      ['r-1', 'exempt', 30_000],
      ['r-2', 'none', 1_500],
    ]);
    const [sixteen, zero, exempt, notSubject] = draft.concepts;
    expect(sixteen?.split.base.centavos).toBe(3_000);
    expect(sixteen?.split.taxes[0]?.amount.centavos).toBe(480);
    expect(zero?.split.taxes[0]).toMatchObject({ factor: 'Tasa', ratePpm: 0 });
    expect(exempt?.split.taxes[0]).toMatchObject({ factor: 'Exento' });
    expect(notSubject?.split.taxObject).toBe('01');
    expect(draft.subtotal.centavos).toBe(3_000 + 2_200 + 30_000 + 1_500);
    expect(draft.taxTotal.centavos).toBe(480);
    expect(draft.roundingDifference).toBe(0);
  });

  it('splits each receipt once per treatment, not once per line', () => {
    // Two lines with the same treatment are added up first, then split once.
    const draft = value(build([receipt('r-1', [line('soda', 10), line('soda', 10, 1)])]));
    expect(draft.concepts).toHaveLength(1);
    expect(draft.concepts[0]?.gross.centavos).toBe(20);
  });

  it('totals match what shoppers paid to the centavo, reporting rounding instead of hiding it', () => {
    const prices = Array.from({ length: 400 }, (_, i) => 1 + i * 37);
    const receipts = prices.map((price, i) => receipt(`r-${i}`, [line('soda', price)], inDay(i)));
    const draft = value(build(receipts));
    expect(draft.gross.centavos).toBe(prices.reduce((a, b) => a + b, 0));
    expect(draft.subtotal.centavos + draft.taxTotal.centavos + draft.roundingDifference).toBe(
      draft.gross.centavos,
    );
    expect(draft.concepts.every((c) => Math.abs(c.split.roundingDifference) <= 1)).toBe(true);
    expect(draft.concepts.some((c) => c.split.roundingDifference !== 0)).toBe(true);
  });

  it('issues nothing when every sale of the period was invoiced or there were none', () => {
    expect(build([])).toEqual({ ok: false, error: 'nothing-to-invoice' });
    expect(build([receipt('r-1', [line('soda', 100)])], ['r-1'])).toEqual({
      ok: false,
      error: 'nothing-to-invoice',
    });
  });

  it('refuses to build when a product lacks confirmed tax data', () => {
    const receipts = [receipt('r-1', [line('soda', 100), line('mystery', 50, 1), line('mystery', 50, 2)])];
    expect(build(receipts)).toEqual({ ok: false, error: 'missing-tax-data' });
    expect(productsWithoutTaxData(receipts, taxFor)).toEqual(['mystery']);
  });

  it('ignores missing tax data on receipts it does not cover', () => {
    const receipts = [
      receipt('r-1', [line('soda', 100)]),
      receipt('r-invoiced', [line('mystery', 100)]),
      receipt('r-other', [line('mystery', 100)], inDay(10), OTHER_STORE),
    ];
    expect(value(build(receipts, ['r-invoiced'])).receiptIds).toEqual(['r-1']);
  });

  it('invoices weighed lines by their total', () => {
    const weighed: CartLine = {
      kind: 'weighed',
      key: 'w-1',
      productId: productId('tortilla'),
      name: 'Tortilla',
      pricePerKg: Money.of(2_400),
      grams: 750,
      total: Money.of(1_800),
    };
    const draft = value(build([receipt('r-1', [weighed, line('soda', 1_160)])]));
    expect(draft.concepts.map((c) => [c.iva, c.gross.centavos])).toEqual([
      ['rate-16', 1_160],
      ['rate-0', 1_800],
    ]);
  });

  it('counts a receipt passed twice once', () => {
    const r = receipt('r-1', [line('soda', 1_160)]);
    const draft = value(build([r, r]));
    expect(draft.receiptIds).toEqual(['r-1']);
    expect(draft.gross.centavos).toBe(1_160);
  });

  it('leaves out receipts with a total of zero, issuing nothing if only those remain', () => {
    const zero = receipt('r-zero', [line('tortilla', 0)]);
    expect(build([zero])).toEqual({ ok: false, error: 'nothing-to-invoice' });
    expect(value(build([zero, receipt('r-1', [line('soda', 100)])])).receiptIds).toEqual(['r-1']);
  });

  it('covers only the month part of a week that crosses months', () => {
    const december = globalPeriodContaining(new Date('2026-12-02T18:00:00.000Z'), 'weekly');
    const inNovember = receipt('r-nov', [line('soda', 100)], new Date('2026-11-30T18:00:00.000Z'));
    const inDecember = receipt('r-dec', [line('soda', 100)], new Date('2026-12-01T18:00:00.000Z'));
    const result = buildGlobalInvoice({
      storeId: DEMO_STORE,
      period: december,
      receipts: [inNovember, inDecember],
      isNominativelyInvoiced: none,
      taxFor,
    });
    expect(value(result).receiptIds).toEqual(['r-dec']);
  });

  it('uses the tax data snapshotted on the line over the catalog (#141)', () => {
    // At the sale the soda was 0 %; the catalog says 16 % today. The invoice follows the sale.
    const snapshotted: CartLine = {
      ...line('soda', 1_000),
      tax: { productKey: '50202306', unitKey: 'H87', iva: 'rate-0' },
    };
    const draft = value(build([receipt('r-1', [snapshotted, line('soda', 1_160, 1)])]));
    expect(draft.concepts.map((c) => [c.iva, c.gross.centavos])).toEqual([
      ['rate-16', 1_160],
      ['rate-0', 1_000],
    ]);
  });

  it('invoices a snapshotted line even when the catalog lost the product', () => {
    const gone: CartLine = {
      ...line('discontinued', 500),
      tax: { productKey: '50202306', unitKey: 'H87', iva: 'rate-16' },
    };
    const receipts = [receipt('r-1', [gone])];
    expect(productsWithoutTaxData(receipts, taxFor)).toEqual([]);
    expect(value(build(receipts)).concepts[0]?.split.base.centavos).toBe(431);
  });

  it('fails loudly if a receipt total disagrees with its lines', () => {
    const broken = Receipt.restore({
      ...receipt('r-1', [line('soda', 100)]).toSnapshot(),
      total: Money.of(101),
    });
    expect(() => build([broken])).toThrow(/do not add up/);
  });
});

describe('globalInvoiceReceipts', () => {
  it('applies the same selection the builder uses', () => {
    const receipts = [receipt('r-1', [line('soda', 100)]), receipt('r-2', [line('soda', 100)], inDay(5))];
    const selected = globalInvoiceReceipts({
      storeId: DEMO_STORE,
      period: day,
      receipts,
      isNominativelyInvoiced: none,
    });
    expect(selected.map((r) => r.id)).toEqual(['r-2', 'r-1']);
  });
});

it('every IVA treatment has a test fixture', () => {
  const covered = new Set<IvaTreatment>(Object.values(TAX).map((t) => t.iva));
  expect([...covered].sort()).toEqual(['exempt', 'none', 'rate-0', 'rate-16']);
});

describe('discounted receipts (#329)', () => {
  const discounted = (id: string, lines: CartLine[], discountCentavos: number): Receipt => {
    const subtotal = Money.sum(lines.map((l) => l.total));
    return Receipt.restore({
      id: receiptId(id),
      storeId: DEMO_STORE,
      checkoutId: checkoutId(`c-${id}`),
      lines,
      subtotal,
      discounts: [{ code: 'demo', amount: Money.of(discountCentavos) }],
      total: subtotal.minus(Money.of(discountCentavos)),
      paymentReference: `SPEI-${id}`,
      issuedAt: inDay(60),
      expiresAt: new Date(inDay(60).getTime() + 30 * 60_000),
      verificationCount: 0,
      firstVerifiedAt: null,
    });
  };

  it('splits the net line totals so the concepts add up to what was paid', () => {
    // 6 000 at 16 % + 4 000 at 0 % = 10 000, discounted by 5 000: 3 000 + 2 000 net.
    const receiptDiscounted = discounted('r-disc', [line('soda', 6_000), line('tortilla', 4_000, 1)], 5_000);
    const draft = value(build([receiptDiscounted]));
    expect(draft.concepts.map((c) => [c.iva, c.gross.centavos])).toEqual([
      ['rate-16', 3_000],
      ['rate-0', 2_000],
    ]);
    expect(Money.sum(draft.concepts.map((concept) => concept.gross))).toEqual(receiptDiscounted.total);
    expect(draft.gross).toEqual(receiptDiscounted.total);
    expect(draft.subtotal.centavos + draft.taxTotal.centavos + draft.roundingDifference).toBe(
      draft.gross.centavos,
    );
  });

  it('spreads a centavo remainder over the treatments and still adds up', () => {
    // 5 000 at 16 % + 3 650 at 0 % = 8 650, discounted by 8 649: one centavo left to invoice.
    const receiptDiscounted = discounted('r-rem', [line('soda', 5_000), line('tortilla', 3_650, 1)], 8_649);
    const draft = value(build([receiptDiscounted]));
    expect(draft.gross).toEqual(receiptDiscounted.total);
    expect(Money.sum(draft.concepts.map((concept) => concept.gross))).toEqual(receiptDiscounted.total);
  });

  it('keeps the invoice identical for a receipt without discounts', () => {
    const draft = value(build([receipt('r-plain', [line('soda', 6_000), line('tortilla', 4_000, 1)])]));
    expect(draft.concepts.map((c) => [c.iva, c.gross.centavos])).toEqual([
      ['rate-16', 6_000],
      ['rate-0', 4_000],
    ]);
  });
});
