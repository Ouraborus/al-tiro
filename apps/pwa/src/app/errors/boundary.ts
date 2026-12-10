import type { Strings } from '../../i18n/es-MX';
import { PATHS } from '../paths';
import { errorFromThrown, type AppError } from './app-error';
import { presentError, type ErrorAction } from './present-error';
import { renderErrorState } from './render-error';

export interface ErrorBoundaryOptions {
  readonly win: Window;
  /** The element the shell renders screens into (`#app`). */
  readonly root: HTMLElement;
  readonly strings: Strings;
  readonly now?: () => Date;
  readonly userAgent?: string;
  readonly copy?: (text: string) => Promise<boolean>;
  /** Reload implementation; defaults to a real reload. */
  readonly reload?: () => void;
  /** Called once per crash. The future error beacon (#77) hooks in here. */
  readonly onCrash?: (error: AppError) => void;
}

export interface ErrorBoundary {
  /** Renders the last-resort screen for a failure that escaped every expected path. */
  show(reason: unknown): void;
  stop(): void;
}

/**
 * The last resort: a failure that is not an expected `Result` (a bug) must never leave a blank
 * or half-swapped screen. The boundary catches uncaught errors, unhandled rejections and screens
 * the router could not render, and replaces the app with one clear recovery screen: retry, go
 * home, and the diagnostics to hand to support.
 *
 * It never reloads by itself (no crash loop), keeps the original error in the console so
 * `e2e` and developers still see it, and shows the first failure only: after a crash the shell
 * cannot be trusted for further messages.
 */
export function installErrorBoundary({
  win,
  root,
  strings,
  now = () => new Date(),
  userAgent,
  copy,
  reload,
  onCrash,
}: ErrorBoundaryOptions): ErrorBoundary {
  let crashed = false;

  const show = (reason: unknown): void => {
    if (crashed) return;
    crashed = true;
    const error = errorFromThrown(reason);
    const lastResort = strings.errorSystem.lastResort;
    const actions: readonly ErrorAction[] = [
      { label: lastResort.retry, recovery: { kind: 'retry' }, primary: true },
      {
        label: lastResort.home,
        recovery: { kind: 'navigate', path: PATHS.home },
        primary: false,
        hard: true,
      },
    ];
    const presentation = presentError(error, {
      strings,
      route: win.location.pathname,
      at: now(),
      online: win.navigator.onLine,
      ...(userAgent === undefined ? {} : { userAgent }),
      copy: lastResort,
      actions,
    });
    const state = renderErrorState(
      presentation,
      { ...(copy === undefined ? {} : { copy }), onRetry: () => (reload ?? (() => win.location.reload()))() },
      { headingLevel: 1 },
    );
    root.replaceChildren(state);
    win.document.title = `${lastResort.title} · ${strings.app.name}`;
    state.focusHeading();
    onCrash?.(error);
  };

  const onError = (event: Event): void => {
    const errorEvent = event as ErrorEvent;
    show(errorEvent.error ?? errorEvent.message);
  };
  const onRejection = (event: Event): void => {
    show((event as PromiseRejectionEvent).reason);
  };

  win.addEventListener('error', onError);
  win.addEventListener('unhandledrejection', onRejection);

  return {
    show,
    stop() {
      win.removeEventListener('error', onError);
      win.removeEventListener('unhandledrejection', onRejection);
    },
  };
}
