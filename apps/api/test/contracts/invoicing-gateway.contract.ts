import { DEMO_STORE } from '@al-tiro/testing';
import { IVA_GENERAL_PPM, IVA_ZERO_PPM, Money, storeId, taxOn } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import {
  type CfdiDraft,
  type CfdiIssuer,
  type CfdiLine,
  type InvoicingGateway,
} from '../../src/application/ports/invoicing-gateway.js';

/** A receiver the provider's registry knows, used to test CFDI 4.0 receiver validation. */
export interface KnownReceiver {
  readonly rfc: string;
  readonly name: string;
  readonly regime: string;
  readonly postalCode: string;
  readonly cfdiUse: string;
}

/**
 * What the contract needs to exercise an adapter. Real PACs run against their sandbox with the
 * published test issuer and test CSD; the fake builds both.
 */
export interface InvoicingGatewayHarness {
  readonly gateway: InvoicingGateway;
  readonly issuer: CfdiIssuer;
  /** A valid CSD for `issuer`. */
  csd(): { certificate: Uint8Array; privateKey: Uint8Array; password: string };
  /** A valid CSD for another RFC than `issuer`. */
  csdOfAnotherRfc(): { certificate: Uint8Array; privateKey: Uint8Array; password: string };
  readonly knownReceiver: KnownReceiver;
  now(): Date;
  /** Present when the adapter's clock can be moved (fake). Time-dependent tests need it. */
  advanceClock?(ms: number): void;
}

let sequence = 0;
const OTHER_STORE = storeId('store-contract-other');

const nextInvoiceId = () => `inv-contract-${Date.now().toString(36)}-${(sequence += 1)}`;

/** A line whose base is `centavos`, taxed at `ratePpm` (IVA). */
export function ivaLine(centavos: number, ratePpm = IVA_GENERAL_PPM, description = 'Producto'): CfdiLine {
  const base = Money.of(centavos);
  return {
    productKey: '50202306',
    unitKey: 'H87',
    description,
    identifier: null,
    quantityMilli: 1_000,
    base,
    taxObject: '02',
    taxes: [{ tax: 'IVA', factor: 'Tasa', ratePpm, base, amount: taxOn(base, ratePpm) }],
  };
}

export function describeInvoicingGatewayContract(
  name: string,
  setup: () => Promise<InvoicingGatewayHarness>,
): void {
  describe(`InvoicingGateway contract: ${name}`, () => {
    const named = (h: InvoicingGatewayHarness, overrides: Partial<CfdiDraft> = {}): CfdiDraft => ({
      invoiceId: nextInvoiceId(),
      storeId: DEMO_STORE,
      issuer: h.issuer,
      receiver: { kind: 'named', ...h.knownReceiver },
      series: 'AT',
      folio: `F${sequence}`,
      issuedAt: h.now(),
      paymentForm: '03',
      paymentMethod: 'PUE',
      lines: [ivaLine(8_621), ivaLine(2_500, IVA_ZERO_PPM, 'Tortilla')],
      relation: null,
      ...overrides,
    });

    const global = (h: InvoicingGatewayHarness, overrides: Partial<CfdiDraft> = {}): CfdiDraft =>
      named(h, {
        receiver: {
          kind: 'public-general',
          periodicity: '01',
          months: String(h.now().getUTCMonth() + 1).padStart(2, '0'),
          year: h.now().getUTCFullYear(),
        },
        ...overrides,
      });

    const registered = async () => {
      const h = await setup();
      const result = await h.gateway.registerIssuer({ storeId: DEMO_STORE, issuer: h.issuer, ...h.csd() });
      expect(result.ok).toBe(true);
      return h;
    };

    it('registers the issuer CSD and reports its certificate and validity', async () => {
      const h = await setup();
      const result = await h.gateway.registerIssuer({ storeId: DEMO_STORE, issuer: h.issuer, ...h.csd() });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.rfc).toBe(h.issuer.rfc);
      expect(result.value.certificateNumber).toMatch(/^\d{20}$/);
      expect(result.value.validUntil.getTime()).toBeGreaterThan(h.now().getTime());
    });

    it('rejects a CSD with the wrong password or of another RFC', async () => {
      const h = await setup();
      const wrong = await h.gateway.registerIssuer({
        storeId: DEMO_STORE,
        issuer: h.issuer,
        ...h.csd(),
        password: 'not-the-password',
      });
      expect(wrong).toEqual({ ok: false, error: 'csd-invalid' });
      const other = await h.gateway.registerIssuer({
        storeId: DEMO_STORE,
        issuer: h.issuer,
        ...h.csdOfAnotherRfc(),
      });
      expect(other).toEqual({ ok: false, error: 'csd-rfc-mismatch' });
    });

    it('refuses to stamp for an issuer without a registered CSD', async () => {
      const h = await setup();
      expect(await h.gateway.issue(named(h))).toEqual({ ok: false, error: 'issuer-not-registered' });
    });

    it('rejects malformed drafts before calling the provider', async () => {
      const h = await registered();
      expect(await h.gateway.issue(named(h, { lines: [] }))).toEqual({ ok: false, error: 'invalid-draft' });
      const valid = ivaLine(1_000);
      const wrongTax: CfdiLine = {
        ...valid,
        taxes: valid.taxes.map((tax) => ({ ...tax, amount: Money.of(1) })),
      };
      expect(await h.gateway.issue(named(h, { lines: [wrongTax] }))).toEqual({
        ok: false,
        error: 'invalid-draft',
      });
    });

    it('stamps a nominative CFDI with the totals of its lines', async () => {
      const h = await registered();
      const result = await h.gateway.issue(named(h));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
      expect(result.value.subtotal).toEqual(Money.of(11_121));
      // 8,621 × 16 % = 1,379.36 → 1,379; tortilla at 0 %.
      expect(result.value.total).toEqual(Money.of(12_500));
      expect(result.value.xml).toContain(result.value.uuid);
    });

    it('is idempotent per invoice id: a retry returns the first CFDI', async () => {
      const h = await registered();
      const draft = named(h);
      const first = await h.gateway.issue(draft);
      const retry = await h.gateway.issue({ ...draft, folio: 'changed' });
      expect(first.ok && retry.ok).toBe(true);
      if (first.ok && retry.ok) expect(retry.value.uuid).toBe(first.value.uuid);
    });

    it('stamps a global invoice to the general public', async () => {
      const h = await registered();
      const result = await h.gateway.issue(global(h));
      expect(result.ok).toBe(true);
    });

    it('names the receiver field that does not match the SAT registry', async () => {
      const h = await registered();
      const receiver = { kind: 'named' as const, ...h.knownReceiver, name: 'OTRO NOMBRE' };
      expect(await h.gateway.issue(named(h, { receiver }))).toEqual({
        ok: false,
        error: 'receiver-mismatch:name',
      });
    });

    it('cancels a small CFDI right away and reports it cancelled', async () => {
      const h = await registered();
      const stamped = await h.gateway.issue(named(h));
      if (!stamped.ok) throw new Error(stamped.error);
      const uuid = stamped.value.uuid;
      expect(
        await h.gateway.cancel({ storeId: DEMO_STORE, uuid, motive: '02', replacementUuid: null }),
      ).toEqual({
        ok: true,
        value: 'cancelled',
      });
      const status = await h.gateway.status(DEMO_STORE, uuid);
      expect(status.ok && status.value.state).toBe('cancelled');
      expect(
        await h.gateway.cancel({ storeId: DEMO_STORE, uuid, motive: '02', replacementUuid: null }),
      ).toEqual({
        ok: false,
        error: 'already-cancelled',
      });
    });

    it('requires the replacing CFDI for motive 01', async () => {
      const h = await registered();
      const stamped = await h.gateway.issue(named(h));
      if (!stamped.ok) throw new Error(stamped.error);
      expect(
        await h.gateway.cancel({
          storeId: DEMO_STORE,
          uuid: stamped.value.uuid,
          motive: '01',
          replacementUuid: null,
        }),
      ).toEqual({
        ok: false,
        error: 'replacement-required',
      });
    });

    it('runs the motive 04 procedure: reissue the global related to the original, then cancel it', async () => {
      const h = await registered();
      const original = await h.gateway.issue(global(h, { lines: [ivaLine(10_000), ivaLine(5_000)] }));
      if (!original.ok) throw new Error(original.error);
      const reissued = await h.gateway.issue(
        global(h, { lines: [ivaLine(10_000)], relation: { type: '04', uuids: [original.value.uuid] } }),
      );
      if (!reissued.ok) throw new Error(reissued.error);
      expect(
        await h.gateway.cancel({
          storeId: DEMO_STORE,
          uuid: original.value.uuid,
          motive: '04',
          replacementUuid: reissued.value.uuid,
        }),
      ).toEqual({ ok: true, value: 'cancelled' });
    });

    it('stamps only with the CSD the store registered itself', async () => {
      const h = await registered();
      expect(await h.gateway.issue(named(h, { storeId: OTHER_STORE }))).toEqual({
        ok: false,
        error: 'issuer-not-registered',
      });
    });

    it("keeps stores apart: same invoice id is another CFDI, and a store cannot see or cancel another store's CFDI", async () => {
      const h = await registered();
      const other = await h.gateway.registerIssuer({ storeId: OTHER_STORE, issuer: h.issuer, ...h.csd() });
      expect(other.ok).toBe(true);
      const draft = named(h);
      const mine = await h.gateway.issue(draft);
      const theirs = await h.gateway.issue({ ...draft, storeId: OTHER_STORE, folio: 'X1' });
      if (!mine.ok || !theirs.ok) throw new Error('stamp failed');
      expect(theirs.value.uuid).not.toBe(mine.value.uuid);
      expect(await h.gateway.status(OTHER_STORE, mine.value.uuid)).toEqual({ ok: false, error: 'not-found' });
      expect(
        await h.gateway.cancel({
          storeId: OTHER_STORE,
          uuid: mine.value.uuid,
          motive: '02',
          replacementUuid: null,
        }),
      ).toEqual({ ok: false, error: 'not-found' });
    });

    it('requires a different CFDI of the same store as replacement for motive 04', async () => {
      const h = await registered();
      const original = await h.gateway.issue(global(h));
      if (!original.ok) throw new Error(original.error);
      const uuid = original.value.uuid;
      expect(
        await h.gateway.cancel({ storeId: DEMO_STORE, uuid, motive: '04', replacementUuid: null }),
      ).toEqual({
        ok: false,
        error: 'replacement-required',
      });
      expect(
        await h.gateway.cancel({ storeId: DEMO_STORE, uuid, motive: '04', replacementUuid: uuid }),
      ).toEqual({
        ok: false,
        error: 'replacement-required',
      });
    });

    it('cancels a large CFDI without acceptance within 24 hours of stamping', async () => {
      const h = await registered();
      const stamped = await h.gateway.issue(named(h, { lines: [ivaLine(150_000)] }));
      if (!stamped.ok) throw new Error(stamped.error);
      expect(
        await h.gateway.cancel({
          storeId: DEMO_STORE,
          uuid: stamped.value.uuid,
          motive: '02',
          replacementUuid: null,
        }),
      ).toEqual({ ok: true, value: 'cancelled' });
    });

    it('answers not-found for an unknown UUID', async () => {
      const h = await registered();
      const unknown = '00000000-0000-4000-8000-ffffffffffff';
      expect(await h.gateway.status(DEMO_STORE, unknown)).toEqual({ ok: false, error: 'not-found' });
      expect(
        await h.gateway.cancel({ storeId: DEMO_STORE, uuid: unknown, motive: '02', replacementUuid: null }),
      ).toEqual({
        ok: false,
        error: 'not-found',
      });
    });

    it('needs the receiver acceptance above MXN 1,000 after 24 hours', async (context) => {
      const h = await registered();
      if (!h.advanceClock) return context.skip();
      const stamped = await h.gateway.issue(named(h, { lines: [ivaLine(150_000)] }));
      if (!stamped.ok) throw new Error(stamped.error);
      h.advanceClock(25 * 60 * 60 * 1_000);
      expect(
        await h.gateway.cancel({
          storeId: DEMO_STORE,
          uuid: stamped.value.uuid,
          motive: '02',
          replacementUuid: null,
        }),
      ).toEqual({
        ok: true,
        value: 'pending-acceptance',
      });
      const status = await h.gateway.status(DEMO_STORE, stamped.value.uuid);
      expect(status.ok && status.value.state).toBe('cancellation-pending');
    });

    it('cancels large global and generic-RFC CFDI without acceptance after 24 hours', async (context) => {
      const h = await registered();
      if (!h.advanceClock) return context.skip();
      const big = [ivaLine(150_000)];
      const globalCfdi = await h.gateway.issue(global(h, { lines: big }));
      const foreign = await h.gateway.issue(
        named(h, {
          lines: big,
          receiver: {
            kind: 'named',
            rfc: 'XEXX010101000',
            name: 'CLIENTE EXTRANJERO',
            regime: '616',
            postalCode: h.issuer.postalCode,
            cfdiUse: 'S01',
          },
        }),
      );
      if (!globalCfdi.ok || !foreign.ok) throw new Error('stamp failed');
      h.advanceClock(25 * 60 * 60 * 1_000);
      for (const uuid of [globalCfdi.value.uuid, foreign.value.uuid])
        expect(
          await h.gateway.cancel({ storeId: DEMO_STORE, uuid, motive: '02', replacementUuid: null }),
        ).toEqual({
          ok: true,
          value: 'cancelled',
        });
    });

    it('refuses cancellations after the annual return month', async (context) => {
      const h = await registered();
      if (!h.advanceClock) return context.skip();
      const stamped = await h.gateway.issue(named(h));
      if (!stamped.ok) throw new Error(stamped.error);
      h.advanceClock(200 * 24 * 60 * 60 * 1_000);
      expect(
        await h.gateway.cancel({
          storeId: DEMO_STORE,
          uuid: stamped.value.uuid,
          motive: '02',
          replacementUuid: null,
        }),
      ).toEqual({
        ok: false,
        error: 'deadline-passed',
      });
    });
  });
}
