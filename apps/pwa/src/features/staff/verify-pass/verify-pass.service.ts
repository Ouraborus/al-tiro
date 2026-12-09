import { apiError } from '../../../app/errors';
import type { AppServices } from '../../../app/composition-root';
import { clearMerchantState } from '../../../services/merchant-state';
import type { StaffSession } from '../../../services/staff-session';
import { resultState, type VerifyState } from './verify-pass-state';

/** One physical scan waiting for its answer, so "Intentar de nuevo" can retry it (#298). */
interface PendingScan {
  readonly qrToken: string;
  readonly scanId: string;
}

/**
 * Turns a scanned receipt code into the screen state, including the audit decision. The account
 * session (HttpOnly cookie) is the only credential, so no token travels through this service.
 */
export class VerifyPassService {
  /** The scan whose answer was lost; `null` when nothing is waiting to be retried. */
  private pending: PendingScan | null = null;

  constructor(private readonly services: AppServices) {}

  session(): StaffSession | null {
    return this.services.staffSession.load();
  }

  /** Records what the count found. Failure is silent: it must never block the exit. */
  async record(receiptId: string, outcome: 'matched' | 'mismatch'): Promise<void> {
    if (this.session()) await this.services.staffApi.recordCheck(receiptId, outcome);
  }

  /**
   * Verifies one physical scan with a fresh idempotency key (#298). Every new camera scan gets a
   * new `scanId`, even when it reads the same receipt QR again.
   */
  async verify(qrToken: string): Promise<VerifyState> {
    return this.send({ qrToken, scanId: crypto.randomUUID() });
  }

  /**
   * Re-sends the failed scan with its original `scanId` (#298). "Intentar de nuevo" after a lost
   * response is the same physical scan, so the server answers the same verdict instead of a false
   * `already-verified`. Returns `null` when there is nothing waiting (the screen should scan again).
   */
  async retryPending(): Promise<VerifyState | null> {
    const pending = this.pending;
    if (pending === null) return null;
    return this.send(pending);
  }

  /** Whether a failed scan is still waiting, so its error can offer a request retry (#298). */
  hasPendingScan(): boolean {
    return this.pending !== null;
  }

  private async send(scan: PendingScan): Promise<VerifyState> {
    const session = this.session();
    if (!session) {
      this.pending = null;
      return { kind: 'unauthorized' };
    }

    const result = await this.services.staffApi.verifyReceipt(scan.qrToken, scan.scanId);
    if (result.ok) {
      this.pending = null;
      return resultState(result.value);
    }
    if (result.error === 'unauthorized') {
      // The API rejected the credential: drop every shared-device trace before sending the
      // reviewer to the login, so `/staff` cannot restore a stale hint and bounce them back (#304).
      this.pending = null;
      clearMerchantState(this.services);
      return { kind: 'unauthorized' };
    }
    // Keep the scan id for the retry; a new camera scan replaces it with a new one.
    this.pending = scan;
    // Every other refusal keeps its stable code so the screen can say what actually happened
    // (a server error is not the staff member's connection; #157).
    return { kind: 'failure', error: apiError(result.error, result.status, result) };
  }
}
