import { beforeEach, describe, expect, it } from 'vitest';
import type { PaymentAccountWebhookParser } from '../../src/application/ports/payment-account-webhook.js';
import type { RawWebhook } from '../../src/application/ports/payment-gateway.js';

export interface PaymentAccountWebhookParserHarness {
  /** A parser that trusts deliveries signed with `secret`. */
  parser(secret: string): PaymentAccountWebhookParser;
  /** Sign a body exactly as the provider would with `secret`, returning the delivery headers. */
  sign(secret: string, body: string): Readonly<Record<string, string>>;
  /** A `bank.account.updated` body (the simulated provider also puts the delivery id in it). */
  body(overrides?: Record<string, unknown>): string;
}

/**
 * Contract every `PaymentAccountWebhookParser` adapter must pass (pey and the simulated provider):
 * a delivery is authenticated before it is read, valid fields are carried through, and forged,
 * tampered or malformed deliveries are rejected with the same error vocabulary as payments.
 */
export function describePaymentAccountWebhookParserContract(
  name: string,
  createHarness: () => PaymentAccountWebhookParserHarness,
): void {
  describe(`PaymentAccountWebhookParser contract: ${name}`, () => {
    const SECRET = 'whsec_contract_secret';
    const OTHER_SECRET = 'whsec_contract_other';
    let harness: PaymentAccountWebhookParserHarness;

    beforeEach(() => {
      harness = createHarness();
    });

    const deliver = (body: string, secret = SECRET): RawWebhook => ({
      headers: harness.sign(secret, body),
      body,
    });

    it('parses a verified delivery: bank account, owning key, status and delivery id', () => {
      const parsed = harness.parser(SECRET).parse(deliver(harness.body()));
      if (!parsed.ok) throw new Error(parsed.error);
      expect(parsed.value).toMatchObject({
        type: 'bank.account.updated',
        bankAccountId: '01JBANK',
        apiKeyId: '01JKEY',
        codiStatus: 'ACTIVE',
      });
      expect(typeof parsed.value.eventId).toBe('string');
      expect(parsed.value.eventId).not.toBe('');
    });

    it('accepts any known CoDi status, not only the ACTIVE transition pey documents', () => {
      for (const codiStatus of ['PENDING', 'PROCESSING', 'ACTIVE', 'ERROR']) {
        const parsed = harness.parser(SECRET).parse(deliver(harness.body({ codiStatus })));
        expect(parsed.ok && parsed.value.codiStatus).toBe(codiStatus);
      }
    });

    it('reads the key id from `apiKeyId` when the payload carries it directly', () => {
      const parsed = harness
        .parser(SECRET)
        .parse(deliver(harness.body({ ownerType: undefined, ownerId: undefined, apiKeyId: '01JKEY2' })));
      expect(parsed.ok && parsed.value.apiKeyId).toBe('01JKEY2');
    });

    it('carries no key id when the owner is not an API key or is missing', () => {
      for (const overrides of [
        { ownerType: 'USER', ownerId: 'user-1' },
        { ownerType: undefined, ownerId: undefined },
      ]) {
        const parsed = harness.parser(SECRET).parse(deliver(harness.body(overrides)));
        expect(parsed.ok && parsed.value.apiKeyId).toBeNull();
      }
    });

    it('rejects a tampered body or a signature made with another secret', () => {
      const body = harness.body();
      // Signed body, tampered in transit: the signature no longer matches the bytes.
      expect(harness.parser(SECRET).parse({ headers: harness.sign(SECRET, body), body: `${body} ` })).toEqual(
        { ok: false, error: 'invalid-signature' },
      );
      expect(harness.parser(SECRET).parse(deliver(body, OTHER_SECRET))).toEqual({
        ok: false,
        error: 'invalid-signature',
      });
    });

    it('rejects malformed payloads even when the delivery is authentic', () => {
      const cases: Record<string, unknown>[] = [
        { bankAccountId: undefined },
        { bankAccountId: 'not an account id' },
        { codiStatus: undefined },
        { codiStatus: 'SOMETHING_ELSE' },
        { ownerType: 'API_KEY', ownerId: 'not an id' },
        { ownerType: 42 },
      ];
      for (const overrides of cases) {
        expect(harness.parser(SECRET).parse(deliver(harness.body(overrides)))).toEqual({
          ok: false,
          error: 'malformed-payload',
        });
      }
      expect(harness.parser(SECRET).parse(deliver('{not json'))).toEqual({
        ok: false,
        error: 'malformed-payload',
      });
    });

    it('answers unsupported-event for another webhook family', () => {
      expect(
        harness.parser(SECRET).parse(deliver(harness.body({ type: 'codi.pn.payment_received' }))),
      ).toEqual({ ok: false, error: 'unsupported-event' });
    });
  });
}
