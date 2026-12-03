import type { Strings } from '../i18n/es-MX';
import { logoMarkSvg } from '../ui';
import { createMenuTrigger } from './app-menu';

export type ShellMessageKind = 'not-found' | 'load-failed';

const ICONS: Record<ShellMessageKind, string> = {
  'not-found': 'warning',
  'load-failed': 'offline',
};

/**
 * Screens the shell owns: the landing page when no store QR was scanned, an unknown address,
 * and a screen whose code could not be downloaded. Same layout as every screen: store band on
 * top, then one message with one next step.
 */
export function createShellMessage(
  kind: ShellMessageKind,
  strings: Strings,
  retry?: () => void,
  openMenu?: () => void,
): HTMLElement {
  const copy = kind === 'not-found' ? strings.shell.notFound : strings.shell.loadFailed;

  const view = document.createElement('article');
  view.className = 'shell-message';
  view.dataset['shellMessage'] = kind;

  const band = document.createElement('header');
  band.className = 'at-band';
  band.innerHTML = `<div class="at-band__top"><span class="at-wordmark">${logoMarkSvg}</span></div>`;
  band.querySelector('.at-wordmark')?.append(strings.app.name);
  // Even a fallback is not a dead end: the menu reaches every other screen (#155).
  band.querySelector('.at-band__top')?.append(createMenuTrigger(strings, openMenu));

  const body = document.createElement('section');
  body.className = 'at-empty shell-message__body';
  body.innerHTML = `<span class="at-empty__icon"><span class="at-icon" style="--icon: var(--icon-${ICONS[kind]})" aria-hidden="true"></span></span>`;
  const title = document.createElement('h1');
  title.textContent = copy.title;
  const text = document.createElement('p');
  text.className = 'at-empty__body';
  text.textContent = copy.body;
  body.append(title, text);

  if (kind === 'not-found') {
    const home = document.createElement('a');
    home.className = 'at-button at-button--secondary';
    home.href = '/';
    home.textContent = strings.shell.notFound.action;
    body.append(home);
  } else if (kind === 'load-failed' && retry) {
    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'at-button at-button--secondary';
    again.textContent = strings.shell.loadFailed.action;
    again.addEventListener('click', retry);
    body.append(again);
  }

  view.append(band, body);
  return view;
}
