import { apiError } from '../../../app/errors';
import type { AppServices } from '../../../app/composition-root';
import type { StaffSession } from '../../../services/staff-session';
import { resultState, type VerifyState } from './verify-pass-state';

/**
 * Turns a scanned receipt code into the screen state, including the audit decision. The account
 * session (HttpOnly cookie) is the only credential, so no token travels through this service.
 */
export class VerifyPassService {
  constructor(private readonly services: AppServices) {}

  session(): StaffSession | null {
    return this.services.staffSession.load();
  }

  /** Records what the count found. Failure is silent: it must never block the exit. */
  async record(receiptId: string, outcome: 'matched' | 'mismatch'): Promise<void> {
    if (this.session()) await this.services.staffApi.recordCheck(receiptId, outcome);
  }

  async verify(qrToken: string): Promise<VerifyState> {
    const session = this.session();
    if (!session) return { kind: 'unauthorized' };

    const result = await this.services.staffApi.verifyReceipt(qrToken);
    if (result.ok) return resultState(result.value);
    if (result.error === 'unauthorized') return { kind: 'unauthorized' };
    // Every other refusal keeps its stable code so the screen can say what actually happened
    // (a server error is not the staff member's connection; #157).
    return { kind: 'failure', error: apiError(result.error, result.status, result) };
  }
}
