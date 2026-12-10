import { describe, expect, it, vi } from 'vitest';
import type { ViewContext } from '../../app/feature';
import { compileRoute } from '../../app/route-pattern';
import { testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { defineElements } from '../../ui';
import { privacyFeature } from './index';
import { PrivacyView } from './privacy-view';

defineElements();
if (!customElements.get('at-privacy')) customElements.define('at-privacy', PrivacyView);

const copy = esMX.privacy;

const mount = (): PrivacyView => {
  const view = document.createElement('at-privacy') as PrivacyView;
  const context: ViewContext = {
    params: {},
    query: new URLSearchParams(),
    strings: esMX,
    services: testServices().services,
    navigate: vi.fn(() => Promise.resolve()),
  };
  view.context = context;
  document.body.replaceChildren(view);
  return view;
};

describe('privacy notice', () => {
  it('renders one title, every section with its heading, and the version', () => {
    const view = mount();
    expect(view.querySelectorAll('h1')).toHaveLength(1);
    expect(view.querySelector('h1')?.textContent).toBe(copy.title);
    expect(view.querySelector('.privacy__version')?.textContent).toBe(copy.version);

    const headings = [...view.querySelectorAll('h2')].map((h) => h.textContent);
    expect(headings).toEqual([...copy.sections.map((s) => s.title), copy.contact.title]);
    for (const section of view.querySelectorAll('section')) {
      const labelledBy = section.getAttribute('aria-labelledby');
      expect(labelledBy && view.querySelector(`#${labelledBy}`)?.tagName).toBe('H2');
    }
    const items = view.querySelectorAll('.privacy__list > li');
    expect(items).toHaveLength(copy.sections.reduce((n, s) => n + s.items.length, 0));
  });

  it('gives a working contact email and a way back home', () => {
    const view = mount();
    const mail = view.querySelector<HTMLAnchorElement>('.privacy__email');
    expect(mail?.getAttribute('href')).toBe(`mailto:${copy.contact.email}`);
    expect(mail?.textContent).toBe(copy.contact.email);
    expect(view.querySelector('.privacy__home')?.getAttribute('href')).toBe('/tiendas');
  });

  it('carries no placeholder text', () => {
    const text = mount().textContent ?? '';
    expect(text).not.toMatch(/pendiente|lorem ipsum|\[|\]/i);
  });

  it('is registered at /privacidad with its title', () => {
    expect(compileRoute(privacyFeature.path).match('/privacidad')).toEqual({});
    expect(privacyFeature.title(esMX)).toBe(copy.title);
  });
});
