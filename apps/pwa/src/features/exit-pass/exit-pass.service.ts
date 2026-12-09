import type { ReceiptQrDto, SessionDto } from '@al-tiro/contracts';
import type { AppServices } from '../../app/composition-root';
import type { ApiResult } from '../../services/api/shopper-api';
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

  /**
   * The next signed code, or the API's refusal. The view needs the refusal: `receipt-expired`
   * means the pass is over, while a transient failure is worth retrying with the code on screen.
   */
  async qr(): Promise<ApiResult<ReceiptQrDto> | null> {
    const session = this.session();
    if (!session) return null;
    return this.services.api.getReceiptQr(session.sessionId);
  }
}
