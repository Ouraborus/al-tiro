import { describe, expect, it } from 'vitest';
import { esMX } from '../i18n/es-MX';
import { bootstrap } from './bootstrap';

describe('bootstrap', () => {
  it('renders the app name and tagline from the es-MX strings', () => {
    const root = document.createElement('main');

    bootstrap(root, esMX);

    expect(root.querySelector('h1')?.textContent).toBe('Al Tiro');
    expect(root.querySelector('p')?.textContent).toBe('Escanea, paga y sal.');
  });
});
