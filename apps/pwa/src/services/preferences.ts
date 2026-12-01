import type { KeyValueStore } from './storage/key-value-store';

/** Things the app remembers about this device between visits. Nothing personal. */
export type PreferenceFlag =
  /** The shopper has already seen how Al Tiro works. */
  'intro-seen';

const KEY = 'preferences';
const PHONE_KEY = 'payment-phone';

export class Preferences {
  constructor(private readonly store: KeyValueStore) {}

  has(flag: PreferenceFlag): boolean {
    return this.read().includes(flag);
  }

  set(flag: PreferenceFlag): void {
    if (!this.has(flag)) this.store.write(KEY, [...this.read(), flag]);
  }

  /**
   * The mobile number CoDi requests are sent to, kept only on this phone and only if the shopper
   * asked us to remember it. Never sent anywhere except in the payment request itself.
   */
  paymentPhone(): string | null {
    const phone = this.store.read(PHONE_KEY);
    return typeof phone === 'string' && /^\d{10}$/.test(phone) ? phone : null;
  }

  rememberPaymentPhone(phone: string | null): void {
    if (phone === null) this.store.remove(PHONE_KEY);
    else this.store.write(PHONE_KEY, phone);
  }

  private read(): string[] {
    const raw = this.store.read(KEY);
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
  }
}
