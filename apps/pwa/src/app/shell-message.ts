import type { Strings } from '../i18n/es-MX';
import { logoMarkHtml } from '../ui';
import { createMenuTrigger } from './app-menu';
import { PATHS } from './paths';
import { appError, presentError, renderErrorState, type ErrorAction } from './errors';

export type ShellMessageKind = 'not-found' | 'load-failed';

export interface ShellMessageOptions {
  readonly retry?: () => void;
  /** Opens the shell's app menu: even a fallback is not a dead end (#155). */
  readonly openMenu?: () => void;
  readonly at?: Date;
  readonly online?: boolean;
  readonly route?: string;
}

/**
 * Screens the shell owns: an unknown address, and a screen whose code could not be downloaded.
 * Both render through the shared error system (ADR-0015), with the store band and the app menu on
 * top, so a shell failure looks like every other error and still says what to do next.
 */
export function createShellMessage(
  kind: ShellMessageKind,
  strings: Strings,
  options: ShellMessageOptions = {},
): HTMLElement {
  const copy = kind === 'not-found' ? strings.shell.notFound : strings.shell.loadFailed;
  const error =
    kind === 'not-found'
      ? appError({ kind: 'not-found', code: 'not-found' })
      : appError({ kind: 'unavailable', code: 'load-failed', retryable: true });
  const actions: readonly ErrorAction[] = [
    kind === 'not-found'
      ? { label: copy.action, recovery: { kind: 'navigate', path: PATHS.home }, primary: true }
      : { label: copy.action, recovery: { kind: 'retry' }, primary: true },
  ];
  const presentation = presentError(error, {
    strings,
    route: options.route ?? location.pathname,
    at: options.at ?? new Date(),
    online: options.online ?? navigator.onLine,
    copy,
    actions,
  });
  const state = renderErrorState(
    presentation,
    options.retry === undefined ? {} : { onRetry: options.retry },
    {
      headingLevel: 1,
      retryOnOnline: kind === 'load-failed',
      showSupport: kind === 'load-failed',
    },
  );

  const view = document.createElement('article');
  view.className = 'shell-message';
  view.dataset['shellMessage'] = kind;

  const band = document.createElement('header');
  band.className = 'at-band';
  band.innerHTML = `<div class="at-band__top"><span class="at-wordmark">${logoMarkHtml}</span></div>`;
  band.querySelector('.at-wordmark')?.append(strings.app.name);
  band.querySelector('.at-band__top')?.append(createMenuTrigger(strings, options.openMenu));

  view.append(band, state);
  return view;
}
