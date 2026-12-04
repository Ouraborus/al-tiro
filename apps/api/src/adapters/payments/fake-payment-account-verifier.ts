import { err, ok, type CodiStatus, type Result } from '@al-tiro/domain';
import type {
  PaymentAccountVerifier,
  PaymentAccountVerifierError,
} from '../../application/ports/payment-account-verifier.js';

export interface FakePaymentAccountVerifierOptions {
  /**
   * The CoDi status the simulated provider answers for accounts it does not know. Defaults to
   * `PENDING`, which is what a freshly registered pey account looks like: this is why a store
   * connected in fake mode stays `demo` until a test scripts it `ACTIVE`.
   */
  readonly defaultCodiStatus?: CodiStatus | null;
}

/**
 * In-memory pey account checker (ADAPTERS=fake): a first-class adapter, not a test hack. With no
 * scripting it accepts any API key and answers `PENDING` for any bank account, so the whole
 * onboarding flow runs without credentials.
 *
 * Tests script it through `acceptKey` (once any key is accepted, unknown keys are refused like
 * pey would), `setCodiStatus` and `failNext`.
 */
export class FakePaymentAccountVerifier implements PaymentAccountVerifier {
  private readonly acceptedKeys = new Set<string>();
  private readonly bankAccounts = new Map<string, CodiStatus>();
  private readonly defaultCodiStatus: CodiStatus | null;
  private scriptedError: PaymentAccountVerifierError | null = null;
  private scriptedStatusError: PaymentAccountVerifierError | null = null;
  private callCount = 0;

  constructor(options: FakePaymentAccountVerifierOptions = {}) {
    this.defaultCodiStatus = options.defaultCodiStatus ?? 'PENDING';
  }

  /** How many verification calls (key or bank account) this verifier has answered. */
  get calls(): number {
    return this.callCount;
  }

  /** Registers a key the simulated provider accepts. With none registered, every key works. */
  acceptKey(apiKey: string): void {
    this.acceptedKeys.add(apiKey);
  }

  /** Registers a bank account with its CoDi status (what `GET /bank-account/{id}` would return). */
  setCodiStatus(bankAccountId: string, codiStatus: CodiStatus): void {
    this.bankAccounts.set(bankAccountId, codiStatus);
  }

  /** Makes the next verification call fail once (provider outage or refusal). */
  failNext(error: PaymentAccountVerifierError = 'provider-unavailable'): void {
    this.scriptedError = error;
  }

  /** Makes the next bank-account status read fail once (e.g. the account was removed at pey). */
  failNextBankAccountRead(error: PaymentAccountVerifierError = 'provider-unavailable'): void {
    this.scriptedStatusError = error;
  }

  async verifyApiKey(apiKey: string): Promise<Result<void, PaymentAccountVerifierError>> {
    this.callCount += 1;
    const scripted = this.takeScriptedError();
    if (scripted) return err(scripted);
    if (!this.accepts(apiKey)) return err('invalid-key');
    return ok(undefined);
  }

  async readCodiStatus(
    apiKey: string,
    bankAccountId: string,
  ): Promise<Result<CodiStatus | null, PaymentAccountVerifierError>> {
    this.callCount += 1;
    const scripted = this.takeScriptedError();
    if (scripted) return err(scripted);
    const statusError = this.takeScriptedStatusError();
    if (statusError) return err(statusError);
    if (!this.accepts(apiKey)) return err('invalid-key');
    return ok(this.bankAccounts.get(bankAccountId) ?? this.defaultCodiStatus);
  }

  private accepts(apiKey: string): boolean {
    return this.acceptedKeys.size === 0 || this.acceptedKeys.has(apiKey);
  }

  private takeScriptedError(): PaymentAccountVerifierError | null {
    const error = this.scriptedError;
    this.scriptedError = null;
    return error;
  }

  private takeScriptedStatusError(): PaymentAccountVerifierError | null {
    const error = this.scriptedStatusError;
    this.scriptedStatusError = null;
    return error;
  }
}
