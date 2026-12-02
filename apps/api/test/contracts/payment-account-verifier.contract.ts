import type { CodiStatus } from '@al-tiro/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PaymentAccountVerifier } from '../../src/application/ports/payment-account-verifier.js';

/**
 * Everything the contract suite needs to play pey's side for one adapter: which key it accepts,
 * which bank account it knows and how to cause an outage.
 */
export interface PaymentAccountVerifierHarness {
  readonly verifier: PaymentAccountVerifier;
  /** A key the simulated provider accepts. */
  readonly acceptedApiKey: string;
  /** A key the simulated provider refuses. */
  readonly rejectedApiKey: string;
  /** A bank account registered for `acceptedApiKey`, whose status is scripted. */
  readonly bankAccountId: string;
  /** The status `GET /bank-account/{bankAccountId}` answers from now on. */
  setCodiStatus(status: CodiStatus): void;
  /** The next provider call fails like an outage (5xx / network). */
  failNextCall(): void;
}

/**
 * The PaymentAccountVerifier contract. Both adapters (real pey over HTTP, in-memory fake) must
 * pass it, which is what lets the composition root swap them for `ADAPTERS=fake`.
 */
export function describePaymentAccountVerifierContract(
  name: string,
  setup: () => Promise<PaymentAccountVerifierHarness> | PaymentAccountVerifierHarness,
): void {
  describe(`PaymentAccountVerifier contract: ${name}`, () => {
    let harness: PaymentAccountVerifierHarness;

    beforeEach(async () => {
      harness = await setup();
    });

    it('accepts a key that the provider accepts', async () => {
      expect(await harness.verifier.verifyApiKey(harness.acceptedApiKey)).toEqual({
        ok: true,
        value: undefined,
      });
    });

    it('refuses a key the provider rejects', async () => {
      expect(await harness.verifier.verifyApiKey(harness.rejectedApiKey)).toEqual({
        ok: false,
        error: 'invalid-key',
      });
    });

    it('reports an outage as provider-unavailable, never a throw', async () => {
      harness.failNextCall();
      expect(await harness.verifier.verifyApiKey(harness.acceptedApiKey)).toEqual({
        ok: false,
        error: 'provider-unavailable',
      });
    });

    it.each<CodiStatus>(['PENDING', 'PROCESSING', 'ACTIVE', 'ERROR'])(
      'reads the CoDi status %s of a registered bank account',
      async (status) => {
        harness.setCodiStatus(status);
        expect(await harness.verifier.readCodiStatus(harness.acceptedApiKey, harness.bankAccountId)).toEqual({
          ok: true,
          value: status,
        });
      },
    );

    it('reports an outage during the status read as provider-unavailable', async () => {
      harness.failNextCall();
      expect(await harness.verifier.readCodiStatus(harness.acceptedApiKey, harness.bankAccountId)).toEqual({
        ok: false,
        error: 'provider-unavailable',
      });
    });
  });
}
