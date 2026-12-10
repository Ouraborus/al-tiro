import type { BuyerPurchaseReceiptStatusDto } from '@al-tiro/contracts';
import type { Strings } from '../../i18n/es-MX';

/** The receipt status as the buyer reads it today: `valid` is still scannable at the exit. */
export type PurchaseStatusCopy = Strings['purchases']['status'];

/** `8 dic, 1:42 p.m.` — the device's own zone, like the rest of the shopper screens (#343). */
const DATE_TIME = new Intl.DateTimeFormat('es-MX', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

/** When the purchase was paid, for the list and the detail. An unreadable instant is not shown raw. */
export function formatPaidAt(instant: string): string {
  const date = new Date(instant);
  return Number.isNaN(date.getTime()) ? '' : DATE_TIME.format(date);
}

/** The visible name of a receipt status; always text, never colour alone (WCAG 1.4.1). */
export function statusLabel(status: BuyerPurchaseReceiptStatusDto, copy: PurchaseStatusCopy): string {
  return status === 'valid' ? copy.valid : status === 'used' ? copy.used : copy.expired;
}

/** The badge class of a status: valid reads as paid, expired as no longer usable. */
export function statusClass(status: BuyerPurchaseReceiptStatusDto): string {
  if (status === 'valid') return 'at-badge at-badge--brand';
  return status === 'expired' ? 'at-badge at-badge--danger' : 'at-badge';
}

const kilograms = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 3 });

/** `745` → `745 g`; `1250` → `1.25 kg`, the same reading as the cart and the receipt. */
export function formatWeight(grams: number): string {
  return grams < 1_000 ? `${grams} g` : `${kilograms.format(grams / 1_000)} kg`;
}
