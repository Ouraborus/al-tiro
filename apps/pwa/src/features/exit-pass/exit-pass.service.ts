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
    const target = this.receiptTarget();
    const session = this.session();
    if (!target) return session ? { kind: 'not-ready' } : { kind: 'no-session' };
    const result = await this.services.api.getReceipt(target.sessionId);
    if (!result.ok) return stateForError(result.error, result.status);
    // The receipt exists: the visit is paid. Keep both credentials on the device, because the
    // session id is the only way to open this receipt again (#292). A remembered receipt belongs
    // to an earlier visit, so it must not mark the current one as paid.
    if (target.current) this.services.session.markCheckoutPaid();
    this.services.session.rememberReceipt(target.sessionId, result.value.expiresAt);
    // The visit is over, so scans still waiting offline will never apply.
    this.services.scans.discard(target.sessionId);
    return stateForReceipt(result.value, this.now());
  }

  async qr(): Promise<ReceiptQrDto | null> {
    const target = this.receiptTarget();
    if (!target) return null;
    const result = await this.services.api.getReceiptQr(target.sessionId);
    return result.ok ? result.value : null;
  }

  /**
   * Whose receipt this screen shows: the current visit's once a payment was started, otherwise
   * the last paid one, which stays reachable for its full exit window even after a new purchase
   * begins (#292). `null` means there is nothing to ask for yet.
   */
  private receiptTarget(): { sessionId: string; current: boolean } | null {
    const session = this.session();
    if (session && this.services.session.hasPaymentRequested()) {
      return { sessionId: session.sessionId, current: true };
    }
    const last = this.services.session.lastReceipt();
    return last ? { sessionId: last.sessionId, current: false } : null;
  }
}
