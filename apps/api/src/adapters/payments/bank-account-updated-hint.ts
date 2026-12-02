import type {
  BankAccountWebhookClaim,
  BankAccountWebhookHint,
} from '../../application/ports/payment-account-webhook.js';
import type { RawWebhook } from '../../application/ports/payment-gateway.js';
import { bankAccountUpdatedClaim } from './bank-account-updated-payload.js';

/**
 * The simulated provider answers with pey's payload shape, so one hint adapter serves both
 * modes: only the signature scheme changes between them.
 */
export class BankAccountUpdatedHint implements BankAccountWebhookHint {
  claimOf(webhook: RawWebhook): BankAccountWebhookClaim | null {
    return bankAccountUpdatedClaim(webhook.body);
  }
}
