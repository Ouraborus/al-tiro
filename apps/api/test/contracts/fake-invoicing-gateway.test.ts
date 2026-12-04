import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { DEMO_STORE } from '@al-tiro/testing';
import {
  FakeInvoicingGateway,
  cancellationDeadline,
} from '../../src/adapters/invoicing/fake-invoicing-gateway.js';
import type { CfdiIssuer } from '../../src/application/ports/invoicing-gateway.js';
import {
  describeInvoicingGatewayContract,
  ivaLine,
  type KnownReceiver,
} from './invoicing-gateway.contract.js';

const ISSUER: CfdiIssuer = {
  rfc: 'EKU9003173C9',
  name: 'ESCUELA KEMPER URGATE',
  regime: '601',
  postalCode: '42501',
};

const RECEIVER: KnownReceiver = {
  rfc: 'GODE561231GR8',
  name: 'EMILIA GÓMEZ DÍAZ',
  regime: '612',
  postalCode: '06600',
  cfdiUse: 'G03',
};

const YEAR_MS = 365 * 24 * 60 * 60 * 1_000;

const newFake = () => {
  const clock = new FixedClock('2026-12-01T18:00:00.000Z');
  const gateway = new FakeInvoicingGateway({ clock, ids: new SequentialIds('cfdi') });
  gateway.registerTaxpayer(RECEIVER.rfc, RECEIVER);
  const csd = (rfc = ISSUER.rfc, serial?: string) =>
    FakeInvoicingGateway.csd(
      rfc,
      new Date(clock.now().getTime() - YEAR_MS),
      new Date(clock.now().getTime() + 3 * YEAR_MS),
      serial,
    );
  return { clock, gateway, csd };
};

describeInvoicingGatewayContract('FakeInvoicingGateway', async () => {
  const { clock, gateway, csd } = newFake();
  return {
    gateway,
    issuer: ISSUER,
    csd: () => csd(),
    csdOfAnotherRfc: () => csd('GODE561231GR8'),
    knownReceiver: RECEIVER,
    now: () => clock.now(),
    advanceClock: (ms) => clock.advance(ms),
  };
});

describe('FakeInvoicingGateway scripting and edge cases', () => {
  const register = async (setup = newFake()) => {
    const result = await setup.gateway.registerIssuer({
      storeId: DEMO_STORE,
      issuer: ISSUER,
      ...setup.csd(),
    });
    expect(result.ok).toBe(true);
    return setup;
  };
  const draft = (now: Date, invoiceId = 'inv-1') => ({
    invoiceId,
    storeId: DEMO_STORE,
    issuer: ISSUER,
    receiver: { kind: 'named' as const, ...RECEIVER },
    series: null,
    folio: '1',
    issuedAt: now,
    paymentForm: '03',
    paymentMethod: 'PUE' as const,
    lines: [ivaLine(1_000)],
    relation: null,
  });

  it('counts stamps, not retries', async () => {
    const { gateway, clock } = await register();
    await gateway.issue(draft(clock.now()));
    await gateway.issue(draft(clock.now()));
    expect(gateway.stamped).toBe(1);
  });

  it('fails one call with a scripted transient error, then recovers', async () => {
    const { gateway, clock } = await register();
    gateway.failNext('issue', 'provider-unavailable');
    expect(await gateway.issue(draft(clock.now()))).toEqual({ ok: false, error: 'provider-unavailable' });
    expect((await gateway.issue(draft(clock.now()))).ok).toBe(true);
    for (const op of ['registerIssuer', 'cancel', 'status'] as const) {
      gateway.failNext(op, 'timeout');
    }
    expect(await gateway.status(DEMO_STORE, 'x')).toEqual({ ok: false, error: 'timeout' });
    expect(
      await gateway.cancel({ storeId: DEMO_STORE, uuid: 'x', motive: '02', replacementUuid: null }),
    ).toEqual({
      ok: false,
      error: 'timeout',
    });
    expect(await gateway.registerIssuer({ storeId: DEMO_STORE, issuer: ISSUER, ...newFake().csd() })).toEqual(
      {
        ok: false,
        error: 'timeout',
      },
    );
  });

  it('rejects non-CSD files, mismatched keys, expired CSDs and generic issuers', async () => {
    const { gateway, clock, csd } = newFake();
    const files = csd();
    const junk = new TextEncoder().encode('not a certificate');
    expect(
      await gateway.registerIssuer({ storeId: DEMO_STORE, issuer: ISSUER, ...files, certificate: junk }),
    ).toEqual({
      ok: false,
      error: 'csd-invalid',
    });
    const otherKey = csd(ISSUER.rfc, '30001000000500009999').privateKey;
    expect(
      await gateway.registerIssuer({ storeId: DEMO_STORE, issuer: ISSUER, ...files, privateKey: otherKey }),
    ).toEqual({
      ok: false,
      error: 'csd-invalid',
    });
    const expired = FakeInvoicingGateway.csd(
      ISSUER.rfc,
      new Date('2020-01-01'),
      new Date(clock.now().getTime() - 1),
    );
    expect(await gateway.registerIssuer({ storeId: DEMO_STORE, issuer: ISSUER, ...expired })).toEqual({
      ok: false,
      error: 'csd-expired',
    });
    expect(
      await gateway.registerIssuer({
        storeId: DEMO_STORE,
        issuer: { ...ISSUER, rfc: 'XAXX010101000' },
        ...files,
      }),
    ).toEqual({ ok: false, error: 'invalid-issuer' });
  });

  it('reports the regime and postal code mismatches by field', async () => {
    const { gateway, clock } = await register();
    const base = draft(clock.now());
    expect(
      await gateway.issue({ ...base, invoiceId: 'a', receiver: { ...base.receiver, regime: '601' } }),
    ).toEqual({
      ok: false,
      error: 'receiver-mismatch:regime',
    });
    expect(
      await gateway.issue({ ...base, invoiceId: 'b', receiver: { ...base.receiver, postalCode: '01000' } }),
    ).toEqual({
      ok: false,
      error: 'receiver-mismatch:postalCode',
    });
    // Unknown receivers are accepted: the fake registry only checks what it was told.
    expect(
      (await gateway.issue({ ...base, invoiceId: 'c', receiver: { ...base.receiver, rfc: 'ABC010101AB1' } }))
        .ok,
    ).toBe(true);
  });

  it('rejects a relation to a CFDI it never stamped', async () => {
    const { gateway, clock } = await register();
    expect(
      await gateway.issue({
        ...draft(clock.now()),
        relation: { type: '04', uuids: ['00000000-0000-4000-8000-000000000999'] },
      }),
    ).toEqual({ ok: false, error: 'provider-rejected' });
  });

  it('plays the receiver accepting or rejecting a pending cancellation', async () => {
    const { gateway, clock } = await register();
    const big = { ...draft(clock.now()), lines: [ivaLine(200_000)] };
    const a = await gateway.issue({ ...big, invoiceId: 'big-a' });
    const b = await gateway.issue({ ...big, invoiceId: 'big-b' });
    if (!a.ok || !b.ok) throw new Error('stamp failed');
    clock.advance(2 * 24 * 60 * 60 * 1_000);
    await gateway.cancel({ storeId: DEMO_STORE, uuid: a.value.uuid, motive: '02', replacementUuid: null });
    await gateway.cancel({ storeId: DEMO_STORE, uuid: b.value.uuid, motive: '02', replacementUuid: null });
    expect(
      await gateway.cancel({ storeId: DEMO_STORE, uuid: a.value.uuid, motive: '02', replacementUuid: null }),
    ).toEqual({
      ok: false,
      error: 'already-cancelled',
    });
    gateway.resolvePendingCancellation(a.value.uuid, true);
    gateway.resolvePendingCancellation(b.value.uuid, false);
    const statusA = await gateway.status(DEMO_STORE, a.value.uuid);
    const statusB = await gateway.status(DEMO_STORE, b.value.uuid);
    expect(statusA.ok && statusA.value.state).toBe('cancelled');
    expect(statusB.ok && statusB.value.state).toBe('cancellation-rejected');
    expect(() => gateway.resolvePendingCancellation(a.value.uuid, true)).toThrow();
  });

  it("puts the cancellation deadline at the end of March (moral) or April (física) of the next year in the draft's zone, Mexico City by default", () => {
    const base = draft(new Date('2026-06-15T12:00:00Z'));
    expect(cancellationDeadline(base).toISOString()).toBe('2027-04-01T05:59:59.999Z');
    expect(cancellationDeadline({ ...base, issuer: { ...ISSUER, rfc: 'GODE561231GR8' } }).toISOString()).toBe(
      '2027-05-01T05:59:59.999Z',
    );
    // Dec 31, 21:00 in Mexico City is already Jan 1 in UTC; the fiscal year is still 2026.
    const newYearsEve = draft(new Date('2027-01-01T03:00:00Z'));
    expect(cancellationDeadline(newYearsEve).toISOString()).toBe('2027-04-01T05:59:59.999Z');
  });

  it("reads the cancellation deadline in the draft's store zone (#153)", () => {
    // 2026-12-31T10:00Z is still Dec 31 in both zones; the month ends the fiscal year in each.
    const base = draft(new Date('2026-12-31T10:00:00Z'));
    // A moral (12-character RFC) cancels by 31 March. Mexico City midnight on 1 April is 06:00Z;
    // Tijuana's is 07:00Z because US daylight saving time is already in force, so the store's
    // deadline is one hour later even though both are the same calendar year.
    expect(cancellationDeadline(base).toISOString()).toBe('2027-04-01T05:59:59.999Z');
    expect(cancellationDeadline({ ...base, timeZone: 'America/Tijuana' }).toISOString()).toBe(
      '2027-04-01T06:59:59.999Z',
    );
  });

  it("reads the fiscal year in the draft's zone at the year boundary (#153)", () => {
    // 2027-01-01T07:30Z is 2027-01-01 01:30 in Mexico City but 2026-12-31 23:30 in Tijuana, so
    // the zone decides which fiscal year's deadline applies: 2028 vs next year's 2027.
    const base = draft(new Date('2027-01-01T07:30:00Z'));
    expect(cancellationDeadline(base).toISOString()).toBe('2028-04-01T05:59:59.999Z');
    expect(cancellationDeadline({ ...base, timeZone: 'America/Tijuana' }).toISOString()).toBe(
      '2027-04-01T06:59:59.999Z',
    );
  });

  it('produces an XML that says it is fake and escapes the folio', async () => {
    const { gateway, clock } = await register();
    const result = await gateway.issue({ ...draft(clock.now()), folio: 'A<1>' });
    if (!result.ok) throw new Error(result.error);
    expect(result.value.xml).toContain('no fiscal validity');
    expect(result.value.xml).toContain('Folio="A&#60;1&#62;"');
    expect(result.value.pdf).toBeNull();
  });
});
