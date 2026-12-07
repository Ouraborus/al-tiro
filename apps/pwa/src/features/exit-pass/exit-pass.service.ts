import type { ReceiptQrDto, SessionDto } from '@al-tiro/contracts';
import type { AppServices } from '../../app/composition-root';
import { stateForError, stateForReceipt, type ExitPassState } from './exit-pass-state';

/** The receipt screen's use of the app services. No DOM. */
export class ExitPassService {
  constructor(
    private readonly services: AppServices,
    private readonly now: () => Date = () => new Date(),
  ) {}

  session(): SessionDto | null {
    return this.services.session.load();
  }

  get online(): boolean {
    return this.services.connectivity.online;
  }

  async load(): Promise<ExitPassState> {
    const session = this.session();
    if (!session) return { kind: 'no-session' };
    // No payment was started in this visit: the receipt cannot exist yet, so do not probe for it
    // (that probe answers 409 and Chrome logs it as a console error, #259).
    if (!this.services.session.hasPaymentRequested()) return { kind: 'not-ready' };
    const result = await this.services.api.getReceipt(session.sessionId);
    if (!result.ok) return stateForError(result.error, result.status);
    // The receipt exists: the visit is over, so scans still waiting offline will never apply.
    this.services.scans.discard(session.sessionId);
    return stateForReceipt(result.value, this.now());
  }

  async qr(): Promise<ReceiptQrDto | null> {
    const session = this.session();
    if (!session) return null;
    const result = await this.services.api.getReceiptQr(session.sessionId);
    return result.ok ? result.value : null;
  }
}
