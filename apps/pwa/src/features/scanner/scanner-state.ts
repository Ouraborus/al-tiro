import type { CartDto, CartLineDto } from '@al-tiro/contracts';
import type { AppError } from '../../app/errors';

/** What the camera is doing. `denied`, `unsupported` and `unavailable` switch to typing codes. */
export type CameraState = 'starting' | 'live' | 'denied' | 'unsupported' | 'unavailable';

/** A scan the shopper may take back: restore the line to `previousQuantity` (0 removes it). */
export interface UndoToken {
  readonly lineKey: string;
  readonly previousQuantity: number;
  readonly name: string;
}

/**
 * The outcome of taking a scan back (#306). The shared `Result` restricts failures to string
 * codes; this screen hands the failure to the error system as an `AppError` (ADR-0015).
 */
export type UndoResult =
  { readonly ok: true; readonly value: CartDto } | { readonly ok: false; readonly error: AppError };

export type ScanResult =
  | { readonly kind: 'added'; readonly cart: CartDto; readonly line: CartLineDto; readonly undo: UndoToken }
  | { readonly kind: 'queued'; readonly pending: number }
  /** A refusal classified by the shared error system (ADR-0015), never a screen-specific code. */
  | { readonly kind: 'problem'; readonly error: AppError }
  /** A repeat of the code just read (the product is still in front of the camera), or busy. */
  | { readonly kind: 'ignored' };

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
