import type { CartDto, CartLineDto } from '@al-tiro/contracts';
import type { ApiErrorCode } from '../../services/api/shopper-api';

/** What the camera is doing. `denied`, `unsupported` and `unavailable` switch to typing codes. */
export type CameraState = 'starting' | 'live' | 'denied' | 'unsupported' | 'unavailable';

/** A scan the shopper may take back: restore the line to `previousQuantity` (0 removes it). */
export interface UndoToken {
  readonly lineKey: string;
  readonly previousQuantity: number;
  readonly name: string;
}

export type ScanProblem = 'not-found' | 'invalid' | 'expired' | 'locked' | 'unavailable';

export type ScanResult =
  | { readonly kind: 'added'; readonly cart: CartDto; readonly line: CartLineDto; readonly undo: UndoToken }
  | { readonly kind: 'queued'; readonly pending: number }
  | { readonly kind: 'problem'; readonly problem: ScanProblem }
  /** A repeat of the code just read (the product is still in front of the camera), or busy. */
  | { readonly kind: 'ignored' };

/** Turns an API refusal into what the shopper can do about it. */
export function problemFor(code: ApiErrorCode): ScanProblem {
  switch (code) {
    case 'product-not-found':
      return 'not-found';
    case 'invalid-barcode':
    case 'validation-failed':
      return 'invalid';
    case 'session-expired':
    case 'session-not-found':
      return 'expired';
    case 'cart-locked':
      return 'locked';
    default:
      return 'unavailable';
  }
}

/**
 * The line a scan changed: a new line, or a unit line whose quantity went up. `previous` is the
 * cart before the scan as this phone knew it.
 */
export function changedLine(
  previous: CartDto | null,
  next: CartDto,
): { line: CartLineDto; previousQuantity: number } | null {
  const before = new Map((previous?.lines ?? []).map((line) => [line.key, line]));
  for (const line of next.lines) {
    const old = before.get(line.key);
    if (!old) return { line, previousQuantity: 0 };
    if (line.kind === 'unit' && old.kind === 'unit' && line.quantity > old.quantity) {
      return { line, previousQuantity: old.quantity };
    }
  }
  return null;
}
