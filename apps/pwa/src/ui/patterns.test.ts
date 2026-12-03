import { describe, expect, it } from 'vitest';
import { createBand, createEmptyState, createWordmark } from './patterns';

const action = (): HTMLButtonElement => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Menú';
  return button;
};

describe('createWordmark', () => {
  it('draws the mark and the app name', () => {
    const wordmark = createWordmark('Al Tiro');
    expect(wordmark.className).toBe('at-wordmark');
    expect(wordmark.querySelector('svg.at-wordmark__mark')).not.toBeNull();
    expect(wordmark.textContent?.trim()).toBe('Al Tiro');
  });
});

describe('createBand', () => {
  it('builds the band with a focusable title, the store chip and the trailing controls', () => {
    const band = createBand({
      appName: 'Al Tiro',
      className: 'cart__band',
      actions: [action()],
      store: 'Súper Al Tiro Demo',
      title: 'Tu carrito',
      lede: 'Revisa tu compra',
    });

    expect(band.className).toBe('at-band cart__band');
    expect(band.querySelector('.at-band__actions button')).not.toBeNull();
    expect(band.querySelector('.at-chip')?.textContent).toContain('Súper Al Tiro Demo');
    const title = band.querySelector('h1');
    expect(title?.className).toBe('at-display');
    expect(title?.textContent).toBe('Tu carrito');
    expect(title?.tabIndex).toBe(-1);
    expect(band.querySelector('.at-band__lede')?.textContent).toBe('Revisa tu compra');
  });

  it('renders the skeleton chip while the store is loading', () => {
    const band = createBand({
      appName: 'Al Tiro',
      store: null,
      title: 'Abriendo la tienda',
      titleClassName: 'store-entry__loading-title',
    });
    expect(band.querySelector('.at-skeleton.at-band__chip-skeleton')).not.toBeNull();
    expect(band.querySelector('.at-chip')).toBeNull();
    expect(band.querySelector('h1')?.className).toBe('store-entry__loading-title');
  });

  it('omits the body when there is no title', () => {
    const band = createBand({ appName: 'Al Tiro', store: null });
    expect(band.querySelector('.at-band__body')).toBeNull();
    expect(band.querySelector('h1')).toBeNull();
  });
});

describe('createEmptyState', () => {
  it('builds the state with a focusable title, body and action', () => {
    const link = document.createElement('a');
    link.className = 'at-button at-button--secondary';
    link.href = '/';
    link.textContent = 'Ir al inicio';

    const section = createEmptyState({
      icon: 'store',
      title: 'No encontramos esta tienda',
      body: 'Pide ayuda al personal de apoyo.',
      className: 'store-entry__error',
      action: link,
    });

    expect(section.className).toBe('at-empty store-entry__error');
    expect(section.querySelector('.at-empty__icon .at-icon')).not.toBeNull();
    const title = section.querySelector('h1');
    expect(title?.textContent).toBe('No encontramos esta tienda');
    expect(title?.tabIndex).toBe(-1);
    expect(section.querySelector('.at-empty__body')?.textContent).toBe('Pide ayuda al personal de apoyo.');
    expect(section.querySelector('a.at-button')).toBe(link);
  });
});
