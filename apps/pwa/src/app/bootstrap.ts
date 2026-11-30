import type { Strings } from '../i18n/es-MX';

/**
 * Mounts the application into `root`.
 * The router, event bus and feature registration arrive with the app shell (issue #13).
 */
export function bootstrap(root: HTMLElement, strings: Strings): void {
  const heading = document.createElement('h1');
  heading.textContent = strings.app.name;

  const tagline = document.createElement('p');
  tagline.textContent = strings.app.tagline;

  root.replaceChildren(heading, tagline);
}
