import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  DEMO_ACCOUNTS_TOGGLE,
  defineElements,
  type DemoAccountItem,
  type DemoAccountsToggleDetail,
} from '../index';

beforeAll(() => defineElements());

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

const ACCOUNTS: readonly DemoAccountItem[] = [
  {
    roleLabel: 'Comprador',
    email: 'comprador@al-tiro.mx',
    copyLabel: 'Copiar el correo del Comprador: comprador@al-tiro.mx',
  },
  {
    roleLabel: 'Vendedor',
    email: 'demo@al-tiro.mx',
    copyLabel: 'Copiar el correo del Vendedor: demo@al-tiro.mx',
  },
];

const mount = (attributes: Record<string, string> = {}): HTMLElementTagNameMap['at-demo-accounts'] => {
  const element = document.createElement('at-demo-accounts');
  const values: Record<string, string> = {
    title: 'Prueba la demo',
    lede: 'Toca un correo o la contraseña para copiarlo.',
    password: 'al-tiro-demo',
    'password-label': 'Contraseña',
    'password-copy-label': 'Copiar la contraseña: al-tiro-demo',
    'password-copied-label': 'Contraseña copiada',
    'email-copied-label': 'Correo copiado',
    'fallback-label': 'No se pudo copiar. Ya está seleccionado: cópialo a mano.',
    'chip-label': 'Cuentas de prueba',
    'collapse-label': 'Ocultar las cuentas',
    'expand-label': 'Ver las cuentas de prueba',
    ...attributes,
  };
  for (const [name, value] of Object.entries(values)) element.setAttribute(name, value);
  element.accounts = ACCOUNTS;
  document.body.append(element);
  return element;
};

const parts = (element: HTMLElement) => {
  const card = element.querySelector<HTMLElement>('.at-demo-accounts__card');
  const chip = element.querySelector<HTMLButtonElement>('.at-demo-accounts__chip');
  const collapse = element.querySelector<HTMLButtonElement>('.at-demo-accounts__collapse');
  const live = element.querySelector<HTMLElement>(':scope > [role="status"]');
  if (!card || !chip || !collapse || !live) throw new Error('demo accounts did not build');
  return { card, chip, collapse, live };
};

describe('<at-demo-accounts>', () => {
  it('renders the title, the lede, the password and every account as a copy button', () => {
    const element = mount();
    const { card, chip } = parts(element);

    expect(card.hidden).toBe(false);
    expect(chip.hidden).toBe(true);
    expect(card.querySelector('.at-demo-accounts__title')?.textContent).toBe('Prueba la demo');
    expect(card.querySelector('.at-demo-accounts__lede')?.textContent).toBe(
      'Toca un correo o la contraseña para copiarlo.',
    );
    expect(card.querySelector('.at-demo-accounts__label')?.textContent).toBe('Contraseña');
    expect(card.querySelector('.at-demo-accounts__collapse')?.textContent).toBe('Ocultar las cuentas');

    const copies = [...card.querySelectorAll('at-copy-value')];
    expect(copies.map((copy) => copy.getAttribute('value'))).toEqual([
      'al-tiro-demo',
      ...ACCOUNTS.map((account) => account.email),
    ]);
    expect(copies.map((copy) => copy.getAttribute('label'))).toEqual([
      'Copiar la contraseña: al-tiro-demo',
      ...ACCOUNTS.map((account) => account.copyLabel),
    ]);
    expect(card.querySelectorAll('.at-demo-accounts__role')).toHaveLength(2);
    expect(chip.textContent).toContain('Cuentas de prueba');
    expect(chip.getAttribute('aria-expanded')).toBe('true');
  });

  it('collapses to the chip and expands back, emitting the choice and keeping focus', () => {
    const element = mount();
    const { card, chip, collapse } = parts(element);
    const events: boolean[] = [];
    element.addEventListener(DEMO_ACCOUNTS_TOGGLE, (event) => {
      events.push((event as CustomEvent<DemoAccountsToggleDetail>).detail.collapsed);
    });

    collapse.focus();
    collapse.click();

    expect(element.collapsed).toBe(true);
    expect(card.hidden).toBe(true);
    expect(chip.hidden).toBe(false);
    expect(document.activeElement).toBe(chip);
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    expect(events).toEqual([true]);

    chip.click();

    expect(element.collapsed).toBe(false);
    expect(card.hidden).toBe(false);
    expect(chip.hidden).toBe(true);
    expect(document.activeElement).toBe(collapse);
    expect(events).toEqual([true, false]);
  });

  it('starts collapsed when the attribute is set, and still expands to the card', () => {
    const element = mount({ collapsed: '' });
    const { card, chip } = parts(element);

    expect(element.collapsed).toBe(true);
    expect(card.hidden).toBe(true);
    expect(chip.hidden).toBe(false);

    chip.click();

    expect(card.hidden).toBe(false);
    expect(chip.hidden).toBe(true);
  });

  it('announces the open card politely, without moving focus', () => {
    vi.useFakeTimers();
    const element = mount();
    const { live } = parts(element);

    vi.advanceTimersByTime(100);
    expect(live.textContent).toBe('Prueba la demo. Toca un correo o la contraseña para copiarlo.');
  });

  it('updates the account list when the shared data changes', () => {
    const element = mount();
    element.accounts = [
      {
        roleLabel: 'Administrador',
        email: 'admin@al-tiro.mx',
        copyLabel: 'Copiar el correo del Administrador: admin@al-tiro.mx',
      },
    ];

    const copies = [...element.querySelectorAll('at-copy-value')];
    expect(copies.map((copy) => copy.getAttribute('value'))).toEqual(['al-tiro-demo', 'admin@al-tiro.mx']);
    expect(element.querySelectorAll('.at-demo-accounts__role')).toHaveLength(1);
  });
});
