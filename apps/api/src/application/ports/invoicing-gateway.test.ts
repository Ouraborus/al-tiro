import { IVA_GENERAL_PPM, Money, storeId } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import {
  cfdiTotals,
  checkCfdiDraft,
  taxAmount,
  type CfdiDraft,
  type CfdiLine,
  type CfdiTax,
} from './invoicing-gateway.js';

const line = (centavos = 10_000): CfdiLine => {
  const base = Money.of(centavos);
  return {
    productKey: '50202306',
    unitKey: 'H87',
    description: 'Leche',
    identifier: 'p-1',
    quantityMilli: 2_000,
    base,
    taxObject: '02',
    taxes: [
      {
        tax: 'IVA',
        factor: 'Tasa',
        ratePpm: IVA_GENERAL_PPM,
        base,
        amount: taxAmount(base, IVA_GENERAL_PPM),
      },
    ],
  };
};

const ivaOf = (l: CfdiLine): CfdiTax => {
  const [tax] = l.taxes;
  if (!tax) throw new Error('fixture line has no tax');
  return tax;
};

const draft = (overrides: Partial<CfdiDraft> = {}): CfdiDraft => ({
  invoiceId: 'inv-1',
  storeId: storeId('store-demo'),
  issuer: { rfc: 'EKU9003173C9', name: 'ESCUELA KEMPER URGATE', regime: '601', postalCode: '42501' },
  receiver: {
    kind: 'named',
    rfc: 'GODE561231GR8',
    name: 'EMILIA',
    regime: '612',
    postalCode: '06600',
    cfdiUse: 'G03',
  },
  series: null,
  folio: '7',
  issuedAt: new Date('2026-12-01T12:00:00Z'),
  paymentForm: '03',
  paymentMethod: 'PUE',
  lines: [line()],
  relation: null,
  ...overrides,
});

describe('CFDI draft rules', () => {
  it('accepts a well-formed draft', () => {
    expect(checkCfdiDraft(draft())).toBeNull();
  });

  it('rounds tax amounts half-up to the centavo', () => {
    expect(taxAmount(Money.of(8_621), IVA_GENERAL_PPM)).toEqual(Money.of(1_379)); // 1,379.36
    expect(taxAmount(Money.of(3_125), IVA_GENERAL_PPM)).toEqual(Money.of(500)); // 500.00
    expect(taxAmount(Money.of(3_128), IVA_GENERAL_PPM)).toEqual(Money.of(500)); // 500.48
    expect(taxAmount(Money.of(3_129), IVA_GENERAL_PPM)).toEqual(Money.of(501)); // 500.64
  });

  it('totals the lines and their taxes', () => {
    expect(cfdiTotals(draft({ lines: [line(10_000), line(2_550)] }))).toEqual({
      subtotal: Money.of(12_550),
      total: Money.of(14_558),
    });
  });

  it('names the first problem', () => {
    const named = draft().receiver;
    if (named.kind !== 'named') throw new Error('fixture');
    const cases: [Partial<CfdiDraft>, string][] = [
      [{ issuer: { ...draft().issuer, rfc: 'XAXX010101000' } }, 'issuer'],
      [{ issuer: { ...draft().issuer, postalCode: '425' } }, 'issuer'],
      [{ receiver: { ...named, cfdiUse: 'gastos' } }, 'receiver'],
      [{ receiver: { ...named, name: ' ' } }, 'receiver'],
      [{ receiver: { kind: 'public-general', periodicity: '01', months: '19', year: 2026 } }, 'receiver'],
      [{ receiver: { kind: 'public-general', periodicity: '04', months: '12', year: 2021 } }, 'receiver'],
      [{ lines: [] }, 'lines'],
      [{ lines: [{ ...line(), productKey: '123' }] }, 'line-keys'],
      [{ lines: [{ ...line(), description: '' }] }, 'line-keys'],
      [{ lines: [{ ...line(), quantityMilli: 0.5 }] }, 'line-quantity'],
      [{ lines: [{ ...line(), taxes: [] }] }, 'line-taxes'],
      [{ lines: [{ ...line(), taxObject: '01' }] }, 'line-taxes'],
      [{ lines: [{ ...line(), taxes: [{ ...ivaOf(line()), base: Money.of(1) }] }] }, 'line-taxes'],
      [{ lines: [{ ...line(), taxes: [{ ...ivaOf(line()), ratePpm: 0.16 }] }] }, 'line-taxes'],
      [{ folio: ' ' }, 'folio'],
      [{ paymentForm: 'CoDi' }, 'payment-form'],
      [{ relation: { type: '04', uuids: [] } }, 'relation'],
    ];
    for (const [overrides, problem] of cases) expect(checkCfdiDraft(draft(overrides))).toBe(problem);
  });

  it('accepts exempt taxes with no amount, and lines not subject to tax', () => {
    const exempt: CfdiLine = {
      ...line(),
      taxes: [{ tax: 'IVA', factor: 'Exento', ratePpm: 0, base: line().base, amount: Money.ZERO }],
    };
    expect(checkCfdiDraft(draft({ lines: [exempt] }))).toBeNull();
    expect(
      checkCfdiDraft(draft({ lines: [{ ...exempt, taxes: [{ ...ivaOf(exempt), amount: Money.of(1) }] }] })),
    ).toBe('line-taxes');
    expect(checkCfdiDraft(draft({ lines: [{ ...line(), taxObject: '01', taxes: [] }] }))).toBeNull();
  });
});
