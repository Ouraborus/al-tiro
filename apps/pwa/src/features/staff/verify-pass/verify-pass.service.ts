import type { AppServices } from '../../../app/composition-root';
import type { StaffSession } from '../../../services/staff-session';
import { resultState, type VerifyState } from './verify-pass-state';

/** Turns a scanned receipt code into the screen state, including the audit decision. */
export class VerifyPassService {
  constructor(private readonly services: AppServices) {}

  session(): StaffSession | null {
    return this.services.staffSession.load();
  }

  async verify(qrToken: string): Promise<VerifyState> {
    const session = this.session();
    if (!session) return { kind: 'unauthorized' };

    const result = await this.services.staffApi.verifyReceipt(session.token, qrToken);
    if (result.ok) return resultState(result.value, this.services.audit);
    return result.error === 'unauthorized' ? { kind: 'unauthorized' } : { kind: 'network' };
  }
}
