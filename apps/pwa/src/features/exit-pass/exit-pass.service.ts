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
    const result = await this.services.api.getReceipt(session.sessionId);
    return result.ok ? stateForReceipt(result.value, this.now()) : stateForError(result.error, result.status);
  }

  async qr(): Promise<ReceiptQrDto | null> {
    const session = this.session();
    if (!session) return null;
    const result = await this.services.api.getReceiptQr(session.sessionId);
    return result.ok ? result.value : null;
  }
}
