import type { Strings } from '../../i18n/es-MX';
import { PATHS } from '../paths';
import type { AppError, ErrorKind } from './app-error';
import { diagnosticsFor, type DiagnosticsLabels } from './diagnostics';
import { errorReference } from './error-reference';

export type ErrorTone = 'danger' | 'warning' | 'info';

/** Icon token names from `ui/icons.css`. The app decides; features may override when adopting. */
export type ErrorIcon =
  | 'warning'
  | 'offline'
  | 'info'
  | 'clock'
  | 'camera-off'
  | 'store'
  | 'shield'
  | 'receipt'
  | 'basket'
  | 'qr-code';

/** What the shopper can do about the failure. Rendered by `render-error.ts`. */
export type Recovery =
  | { readonly kind: 'retry' }
  | { readonly kind: 'navigate'; readonly path: string }
  | { readonly kind: 'none' };

export interface ErrorAction {
  readonly label: string;
  readonly recovery: Recovery;
  readonly primary: boolean;
  /** Full page navigation instead of client-side routing: used when the shell may be broken. */
  readonly hard?: boolean;
}

/** What happened + what to do now. The screen provides it when it has specific wording. */
export interface ErrorCopy {
  readonly title: string;
  readonly body: string;
  /** Verb-first label of the recovery action, when the screen's wording is better than ours. */
  readonly action?: string;
}

/** Labels of the reference code and the copy-details button (`errorSystem.support`). */
export interface ErrorSupportCopy {
  readonly referenceLabel: string;
  /** Label of the server request id, shown next to the client reference (#171). */
  readonly requestLabel: string;
  readonly copy: string;
  readonly copied: string;
  readonly copyFailed: string;
}

export interface ErrorPresentation {
  readonly copy: ErrorCopy;
  readonly tone: ErrorTone;
  readonly icon: ErrorIcon;
  readonly actions: readonly ErrorAction[];
  /** `ALT-XXXXX`, shown under the message and read out to staff or support. */
  readonly reference: string;
  /** The block "Copiar detalles" puts on the clipboard. */
  readonly diagnostics: string;
  readonly support: ErrorSupportCopy;
  /** The API's id for the request, when it answered: shown next to the reference (#171). */
  readonly requestId: string | null;
  /** The real wait of a rate limit, from `Retry-After`; `null` when there is none. */
  readonly wait: string | null;
}

export interface PresentErrorOptions {
  readonly strings: Strings;
  /** Current screen path, for the reference and the diagnosis. Query values are stripped. */
  readonly route: string;
  readonly at: Date;
  readonly online: boolean;
  readonly userAgent?: string;
  /** The screen's own wording; when absent, the shared copy for the kind is used. */
  readonly copy?: ErrorCopy;
  readonly icon?: ErrorIcon;
  /** Overrides the kind's severity when the context calls for it (a held camera is no error). */
  readonly tone?: ErrorTone;
  /** The screen's own way out; when absent, the kind's default rule applies. */
  readonly recovery?: Recovery;
  /** Fully overrides the actions (e.g. the last-resort screen offers retry *and* home). */
  readonly actions?: readonly ErrorAction[];
}

/**
 * `danger` is chile: a failure that blocks the journey or is unexpected. `warning` is
 * cempasúchil: we are waiting on a state or on the shopper. `info` is neutral: offline is not an
 * error, the app keeps trying (see `DESIGN.md`).
 */
const TONE_BY_KIND: Record<ErrorKind, ErrorTone> = {
  offline: 'info',
  unavailable: 'danger',
  'rate-limited': 'warning',
  'expired-visit': 'warning',
  'visit-paid': 'info',
  'not-found': 'warning',
  conflict: 'warning',
  'invalid-input': 'danger',
  auth: 'warning',
  permission: 'warning',
  bug: 'danger',
};

const ICON_BY_KIND: Record<ErrorKind, ErrorIcon> = {
  offline: 'offline',
  unavailable: 'warning',
  'rate-limited': 'clock',
  'expired-visit': 'clock',
  'visit-paid': 'receipt',
  'not-found': 'info',
  conflict: 'info',
  'invalid-input': 'warning',
  auth: 'shield',
  permission: 'shield',
  bug: 'warning',
};

/**
 * The default way out of each kind. Not every failure is recoverable by the shopper: a store
 * that never connected payments, an invalid field or a missing camera need staff, another
 * device or a fix, so those offer no button (only the support reference). Screens override this
 * when they know the exact next screen (a locked cart goes to checkout, an expired visit to the
 * entry).
 */
function defaultRecovery(error: AppError): Recovery {
  switch (error.kind) {
    case 'offline':
    case 'unavailable':
    case 'rate-limited':
      return error.retryable ? { kind: 'retry' } : { kind: 'none' };
    case 'bug':
      return { kind: 'retry' };
    case 'expired-visit':
    case 'not-found':
      return { kind: 'navigate', path: PATHS.home };
    // The receipt is the proof of the paid purchase: it comes before anything else (#292).
    case 'visit-paid':
      return { kind: 'navigate', path: PATHS.receipt };
    case 'auth':
      return { kind: 'navigate', path: PATHS.merchantAuth };
    case 'conflict':
    case 'invalid-input':
    case 'permission':
      return { kind: 'none' };
  }
}

function labelFor(recovery: Recovery, copy: ErrorCopy, strings: Strings): string {
  if (copy.action) return copy.action;
  switch (recovery.kind) {
    case 'retry':
      return strings.errorSystem.recovery.retry;
    case 'navigate':
      if (recovery.path === PATHS.home) return strings.errorSystem.recovery.home;
      if (recovery.path === PATHS.merchantAuth) return strings.errorSystem.recovery.signIn;
      return strings.errorSystem.recovery.continue;
    case 'none':
      return '';
  }
}

function defaultActions(
  error: AppError,
  recovery: Recovery,
  copy: ErrorCopy,
  strings: Strings,
): readonly ErrorAction[] {
  if (recovery.kind === 'none') return [];
  // A paid visit has two ways out and neither pretends the receipt is gone: open the receipt, or
  // start another purchase. Screens that know the store code override the second destination.
  if (error.kind === 'visit-paid') {
    const fallback = strings.errorSystem.fallback['visit-paid'];
    return [
      { label: fallback.action, recovery: { kind: 'navigate', path: PATHS.receipt }, primary: true },
      { label: fallback.startOver, recovery: { kind: 'navigate', path: PATHS.home }, primary: false },
    ];
  }
  return [{ label: labelFor(recovery, copy, strings), recovery, primary: true }];
}

/**
 * Turns a failure into everything a screen needs to render it. This is the only place that
 * decides how an error looks, what it says when the screen has no copy, and where the shopper
 * goes next, so the same failure is presented the same way everywhere.
 */
export function presentError(error: AppError, options: PresentErrorOptions): ErrorPresentation {
  const { strings } = options;
  const copy: ErrorCopy = options.copy ?? strings.errorSystem.fallback[error.kind];
  const recovery = options.recovery ?? defaultRecovery(error);
  const reference = errorReference(options.at, error.code, options.route);
  return {
    copy,
    tone: options.tone ?? TONE_BY_KIND[error.kind],
    icon: options.icon ?? ICON_BY_KIND[error.kind],
    actions: options.actions ?? defaultActions(error, recovery, copy, strings),
    reference,
    diagnostics: diagnosticsFor({
      reference,
      at: options.at,
      route: options.route,
      error,
      online: options.online,
      labels: strings.errorSystem.diagnostics satisfies DiagnosticsLabels,
      ...(options.userAgent === undefined ? {} : { userAgent: options.userAgent }),
    }),
    support: strings.errorSystem.support,
    requestId: error.requestId,
    wait:
      error.kind === 'rate-limited' && error.retryAfterSeconds !== null
        ? strings.errorSystem.retryAfter(error.retryAfterSeconds)
        : null,
  };
}
