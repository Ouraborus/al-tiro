import { DEMO_STORE } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { merchantId } from '../shared/ids.js';
import { EntryCode } from './entry-code.js';
import {
  createInvoicingIssuer,
  invoicingState,
  invoicingTimeZone,
  type InvoicingCertificate,
} from './invoicing-setup.js';
import { Store } from './store.js';

const issuer = { rfc: 'EKU9003173C9', name: 'ESCUELA KEMPER URGATE', regime: '601', postalCode: '42501' };
const now = new Date('2026-12-01T12:00:00Z');
const cert = (rfc = issuer.rfc, validUntil = new Date('2030-01-01T00:00:00Z')): InvoicingCertificate => ({
  number: '30001000000500003416',
  rfc,
  validFrom: new Date('2026-01-01T00:00:00Z'),
  validUntil,
});

const store = () => {
  const code = EntryCode.parse('esquina');
  if (!code.ok) throw new Error(code.error);
  const created = Store.register({
    id: DEMO_STORE,
    name: 'La Esquina',
    branch: null,
    entryCode: code.value,
    paymentMode: 'demo',
    now,
    merchantId: merchantId('m-1'),
  });
  if (!created.ok) throw new Error(created.error);
  return created.value;
};

describe('invoicing issuer', () => {
  it('normalises a valid issuer', () => {
    expect(
      createInvoicingIssuer({
        rfc: ' eku9003173c9 ',
        name: ' Escuela   Kemper  ',
        regime: '601',
        postalCode: '42501 ',
      }),
    ).toEqual({
      ok: true,
      value: { rfc: 'EKU9003173C9', name: 'Escuela Kemper', regime: '601', postalCode: '42501' },
    });
  });

  it('names the invalid field', () => {
    expect(createInvoicingIssuer({ ...issuer, rfc: 'nope' })).toEqual({ ok: false, error: 'invalid-rfc' });
    expect(createInvoicingIssuer({ ...issuer, rfc: 'XAXX010101000' })).toEqual({
      ok: false,
      error: 'generic-rfc',
    });
    expect(createInvoicingIssuer({ ...issuer, name: ' ' })).toEqual({ ok: false, error: 'invalid-name' });
    expect(createInvoicingIssuer({ ...issuer, name: 'x'.repeat(255) })).toEqual({
      ok: false,
      error: 'invalid-name',
    });
    expect(createInvoicingIssuer({ ...issuer, regime: '60' })).toEqual({
      ok: false,
      error: 'invalid-regime',
    });
    expect(createInvoicingIssuer({ ...issuer, postalCode: '425' })).toEqual({
      ok: false,
      error: 'invalid-postal-code',
    });
  });
});

describe('store invoicing setup', () => {
  it('starts not configured and restores old snapshots as not configured', () => {
    expect(store().invoicing).toBeNull();
    const legacy = { ...store().toSnapshot() };
    delete (legacy as { invoicing?: unknown }).invoicing;
    expect(Store.restore(legacy).invoicing).toBeNull();
    expect(invoicingState(null, now)).toBe('not-configured');
  });

  it('walks from profile to active, and pauses when the CSD expires', () => {
    const configured = store().configureInvoicing(issuer, 'al-tiro', now);
    expect(invoicingState(configured.invoicing, now)).toBe('needs-certificate');
    const active = configured.withInvoicingCertificate(cert(), now);
    expect(invoicingState(active.invoicing, now)).toBe('active');
    expect(invoicingState(active.invoicing, new Date('2030-01-01T00:00:00Z'))).toBe('certificate-expired');
    const early = new Date((active.invoicing?.certificate?.validFrom.getTime() ?? 0) - 1);
    expect(invoicingState(active.invoicing, early)).toBe('certificate-not-yet-valid');
    expect(invoicingState(active.invoicing, active.invoicing?.certificate?.validFrom ?? now)).toBe('active');
    expect(invoicingState(active.configureInvoicing(issuer, 'external', now).invoicing, now)).toBe(
      'external',
    );
  });

  it('keeps the CSD when the RFC stays, and drops it when the RFC changes', () => {
    const active = store().configureInvoicing(issuer, 'al-tiro', now).withInvoicingCertificate(cert(), now);
    expect(
      active.configureInvoicing({ ...issuer, name: 'OTRO NOMBRE' }, 'al-tiro', now).invoicing?.certificate,
    ).not.toBeNull();
    expect(
      active.configureInvoicing({ ...issuer, rfc: 'GODE561231GR8' }, 'al-tiro', now).invoicing?.certificate,
    ).toBeNull();
  });

  it('refuses a certificate without a profile or of another RFC', () => {
    expect(() => store().withInvoicingCertificate(cert(), now)).toThrow();
    expect(() =>
      store().configureInvoicing(issuer, 'al-tiro', now).withInvoicingCertificate(cert('GODE561231GR8'), now),
    ).toThrow();
  });
});

describe('invoicing time zone (#146)', () => {
  it('defaults to Mexico City, including for setups saved before it existed', () => {
    expect(invoicingTimeZone(null)).toBe('America/Mexico_City');
    const configured = store().configureInvoicing(issuer, 'al-tiro', now);
    expect(configured.invoicing).not.toHaveProperty('timeZone');
    expect(invoicingTimeZone(configured.invoicing)).toBe('America/Mexico_City');
  });

  it('stores a chosen zone, keeps it when a later change omits it, and survives the snapshot', () => {
    const cancun = store().configureInvoicing(issuer, 'al-tiro', now, 'America/Cancun');
    expect(invoicingTimeZone(cancun.invoicing)).toBe('America/Cancun');
    const renamed = cancun.configureInvoicing({ ...issuer, name: 'OTRO NOMBRE' }, 'al-tiro', now);
    expect(invoicingTimeZone(renamed.invoicing)).toBe('America/Cancun');
    const moved = renamed.configureInvoicing(issuer, 'al-tiro', now, 'America/Tijuana');
    expect(invoicingTimeZone(Store.restore(moved.toSnapshot()).invoicing)).toBe('America/Tijuana');
  });
});
