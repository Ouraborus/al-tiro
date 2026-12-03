import type { AtErrorState } from '../../ui/elements/error-state';
import type { ErrorAction, ErrorPresentation } from './present-error';

export interface ErrorStateHandlers {
  /** Called by the retry action and by `retry-on-online` when the connection returns. */
  readonly onRetry?: () => void;
  /** Client-side navigation for a `navigate` action; without it the link does a page load. */
  readonly onNavigate?: (path: string) => void;
  /** Clipboard implementation. Defaults to the Clipboard API with a legacy fallback. */
  readonly copy?: (text: string) => Promise<boolean>;
}

export interface RenderErrorOptions {
  /** 1 for a full-screen error, 2 (default) for a section inside a screen. */
  readonly headingLevel?: 1 | 2 | 3;
  /** Retry by itself when the device reconnects; only useful when an `onRetry` handler exists. */
  readonly retryOnOnline?: boolean;
  /** Show the reference code and the "Copiar detalles" button (default true). */
  readonly showSupport?: boolean;
}

/** Clipboard API where available, with the `execCommand` fallback for insecure contexts. */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path: a denied permission must not break the screen.
  }
  try {
    if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false;
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    return copied;
  } catch {
    return false;
  }
}

function node(tag: string, className: string, text?: string): HTMLElement {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function actionNode(
  action: ErrorAction,
  handlers: ErrorStateHandlers,
): HTMLButtonElement | HTMLAnchorElement {
  const classes = action.primary ? 'at-button at-button--primary' : 'at-button at-button--secondary';
  if (action.recovery.kind === 'navigate') {
    const anchor = document.createElement('a');
    anchor.className = classes;
    anchor.href = action.recovery.path;
    anchor.textContent = action.label;
    if (action.hard) anchor.dataset['router'] = 'off';
    else if (handlers.onNavigate) {
      anchor.addEventListener('click', (event) => {
        event.preventDefault();
        handlers.onNavigate?.(action.recovery.kind === 'navigate' ? action.recovery.path : '/');
      });
    }
    return anchor;
  }
  const button = document.createElement('button');
  button.type = 'button';
  button.className = classes;
  button.textContent = action.label;
  if (action.recovery.kind === 'retry') button.addEventListener('click', () => handlers.onRetry?.());
  return button;
}

/**
 * The one way an error is rendered: the `<at-error-state>` primitive plus the actions the
 * presentation resolved, the reference code and the copy-details button. Features never build
 * error markup by hand.
 */
export function renderErrorState(
  presentation: ErrorPresentation,
  handlers: ErrorStateHandlers = {},
  options: RenderErrorOptions = {},
): AtErrorState {
  const state = document.createElement('at-error-state') as AtErrorState;
  state.setAttribute('heading', presentation.copy.title);
  state.setAttribute('body', presentation.copy.body);
  state.setAttribute('icon', presentation.icon);
  state.setAttribute('tone', presentation.tone);
  state.setAttribute('heading-level', String(options.headingLevel ?? 2));

  if (presentation.wait !== null) {
    state.append(node('p', 'at-error__wait', presentation.wait));
  }

  if (presentation.actions.length > 0) {
    const actions = node('div', 'at-error__actions');
    for (const action of presentation.actions) actions.append(actionNode(action, handlers));
    state.append(actions);
  }

  if (options.showSupport ?? true) {
    const support = node('div', 'at-error__support');
    const request =
      presentation.requestId === null
        ? ''
        : ` · ${presentation.support.requestLabel}: ${presentation.requestId}`;
    const reference = node(
      'p',
      'at-error__reference',
      `${presentation.support.referenceLabel}: ${presentation.reference}${request}`,
    );
    const status = node('p', 'at-visually-hidden');
    status.setAttribute('role', 'status');
    const copyButton = document.createElement('button');
    copyButton.type = 'button';
    copyButton.className = 'at-button at-button--ghost';
    copyButton.textContent = presentation.support.copy;
    copyButton.addEventListener('click', () => {
      void (async () => {
        const copy = handlers.copy ?? copyToClipboard;
        const copied = await copy(presentation.diagnostics);
        copyButton.textContent = copied ? presentation.support.copied : presentation.support.copy;
        status.textContent = copied ? presentation.support.copied : presentation.support.copyFailed;
      })();
    });
    support.append(reference, copyButton, status);
    state.append(support);
  }

  if (options.retryOnOnline) {
    state.setAttribute('retry-on-online', '');
    state.addEventListener('retry', () => handlers.onRetry?.());
  }

  state.setAttribute('data-error-state', presentation.reference);
  return state;
}
