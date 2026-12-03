import { storeId } from '@al-tiro/domain';
import { describe, expect, it, vi } from 'vitest';
import { InMemoryOperationCounters } from '../../../src/adapters/observability/in-memory-operation-counters.js';
import type { RawWebhook } from '../../../src/application/ports/payment-gateway.js';
import type { HandleBankAccountWebhook } from '../../../src/application/use-cases/payments/handle-bank-account-webhook.js';
import type { HandlePaymentWebhook } from '../../../src/application/use-cases/payments/handle-payment-webhook.js';
import {
  HandleProviderWebhook,
  claimedWebhookType,
} from '../../../src/application/use-cases/payments/handle-provider-webhook.js';

const webhook = (body: unknown): RawWebhook => ({
  headers: { 'content-type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

describe('claimedWebhookType', () => {
  it('reads the type a delivery claims, and answers null for anything else', () => {
    expect(claimedWebhookType('{"type":"bank.account.updated"}')).toBe('bank.account.updated');
    expect(claimedWebhookType('{"type":"codi.pn.payment_received"}')).toBe('codi.pn.payment_received');
    expect(claimedWebhookType('{"type":42}')).toBeNull();
    expect(claimedWebhookType('{"id":"x"}')).toBeNull();
    expect(claimedWebhookType('["bank.account.updated"]')).toBeNull();
    expect(claimedWebhookType('{not json')).toBeNull();
  });
});

describe('HandleProviderWebhook', () => {
  const payments = { execute: vi.fn(() => Promise.resolve({ status: 'applied' as const })) };
  const bankAccounts = { execute: vi.fn(() => Promise.resolve({ status: 'applied' as const })) };
  const counters = new InMemoryOperationCounters();
  const handler = new HandleProviderWebhook({
    payments: payments as unknown as HandlePaymentWebhook,
    bankAccounts: bankAccounts as unknown as HandleBankAccountWebhook,
    counters,
  });

  it('sends a bank-account delivery to the account handler', async () => {
    payments.execute.mockClear();
    bankAccounts.execute.mockClear();

    expect(await handler.execute(storeId('store-1'), webhook({ type: 'bank.account.updated' }))).toEqual({
      status: 'applied',
    });
    expect(bankAccounts.execute).toHaveBeenCalledWith(storeId('store-1'), expect.anything());
    expect(payments.execute).not.toHaveBeenCalled();
  });

  it('sends every other delivery to the payment handler', async () => {
    payments.execute.mockClear();
    bankAccounts.execute.mockClear();

    await handler.execute(null, webhook({ type: 'codi.pn.payment_received' }));
    await handler.execute(null, webhook({ id: 'no-type' }));
    await handler.execute(null, webhook('{not json'));

    expect(payments.execute).toHaveBeenCalledTimes(3);
    expect(bankAccounts.execute).not.toHaveBeenCalled();
  });

  it('counts one bucket per delivery and leaves needs-review to the settlement', async () => {
    const fresh = new InMemoryOperationCounters();
    for (const status of ['applied', 'duplicate', 'rejected', 'ignored', 'needs-review'] as const) {
      const local = new HandleProviderWebhook({
        payments: {
          execute: vi.fn(() => Promise.resolve({ status })),
        } as unknown as HandlePaymentWebhook,
        bankAccounts: { execute: vi.fn() } as unknown as HandleBankAccountWebhook,
        counters: fresh,
      });
      await local.execute(null, webhook({ type: 'codi.pn.payment_received' }));
    }

    expect(fresh.snapshot()).toMatchObject({
      webhooksAccepted: 1,
      webhooksDuplicate: 1,
      webhooksRejected: 1,
      webhooksIgnored: 1,
      // Counted by PaymentSettlement when the checkout state rejects the outcome, not here.
      settlementsNeedsReview: 0,
    });
  });
});
