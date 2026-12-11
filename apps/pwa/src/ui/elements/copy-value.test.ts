import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineElements } from '../index';

beforeAll(() => defineElements());

const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

const setClipboard = (clipboard: unknown): void => {
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
};

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const mount = (attributes: Record<string, string>): HTMLElementTagNameMap['at-copy-value'] => {
  const element = document.createElement('at-copy-value');
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
  return element;
};

const parts = (element: HTMLElement) => {
  const button = element.querySelector('button');
  const icon = element.querySelector<HTMLElement>('.at-copy-value__icon');
  const live = element.querySelector<HTMLElement>('[role="status"]');
  if (!button || !icon || !live) throw new Error('copy value did not build');
  return { button, icon, live };
};

const EMAIL = 'comprador@al-tiro.mx';
const EMAIL_LABEL = `Copiar el correo del Comprador: ${EMAIL}`;
const COPIED = 'Correo copiado';
const FALLBACK = 'No se pudo copiar. Ya está seleccionado: cópialo a mano.';

describe('<at-copy-value>', () => {
  it('names what it copies, writes the value and confirms politely', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    const element = mount({
      value: EMAIL,
      label: EMAIL_LABEL,
      'copied-label': COPIED,
      'fallback-label': FALLBACK,
    });
    const { button, icon, live } = parts(element);

    expect(button.getAttribute('aria-label')).toBe(EMAIL_LABEL);
    expect(element.querySelector('.at-copy-value__value')?.textContent).toBe(EMAIL);

    button.click();
    await flush();

    expect(writeText).toHaveBeenCalledWith(EMAIL);
    expect(icon.style.getPropertyValue('--icon')).toBe('var(--icon-check)');
    expect(button.classList.contains('at-copy-value--copied')).toBe(true);
    expect(live.textContent).toBe('');

    vi.advanceTimersByTime(100);
    expect(live.textContent).toBe(COPIED);

    // The check is temporary; the button stays enabled for a second copy.
    vi.advanceTimersByTime(1_500);
    expect(icon.style.getPropertyValue('--icon')).toBe('var(--icon-copy)');
    expect(button.classList.contains('at-copy-value--copied')).toBe(false);
  });

  it('names the password by its value too', () => {
    const element = mount({
      value: 'al-tiro-demo',
      label: 'Copiar la contraseña: al-tiro-demo',
      'copied-label': 'Contraseña copiada',
      'fallback-label': FALLBACK,
    });
    expect(parts(element).button.getAttribute('aria-label')).toBe('Copiar la contraseña: al-tiro-demo');
  });

  it('selects the value and announces the fallback when the write rejects', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    setClipboard({ writeText });
    const element = mount({
      value: EMAIL,
      label: EMAIL_LABEL,
      'copied-label': COPIED,
      'fallback-label': FALLBACK,
    });
    const { button, icon, live } = parts(element);

    button.click();
    await flush();
    vi.advanceTimersByTime(100);

    expect(icon.style.getPropertyValue('--icon')).toBe('var(--icon-copy)');
    expect(live.textContent).toBe(FALLBACK);
    // The text is selected, so it can be copied by hand.
    expect(window.getSelection()?.toString()).toBe(EMAIL);
  });

  it('uses the same fallback when the Clipboard API is missing', async () => {
    vi.useFakeTimers();
    setClipboard(undefined);
    const element = mount({
      value: EMAIL,
      label: EMAIL_LABEL,
      'copied-label': COPIED,
      'fallback-label': FALLBACK,
    });
    const { button, live } = parts(element);

    expect(() => button.click()).not.toThrow();
    await flush();
    vi.advanceTimersByTime(100);

    expect(live.textContent).toBe(FALLBACK);
    expect(window.getSelection()?.toString()).toBe(EMAIL);
  });

  it('never throws when writeText fails synchronously', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(() => {
      throw new Error('boom');
    });
    setClipboard({ writeText });
    const element = mount({
      value: EMAIL,
      label: EMAIL_LABEL,
      'copied-label': COPIED,
      'fallback-label': FALLBACK,
    });
    const { button, live } = parts(element);

    expect(() => button.click()).not.toThrow();
    await flush();
    vi.advanceTimersByTime(100);
    expect(live.textContent).toBe(FALLBACK);
  });

  it('keeps an empty value quiet', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    const element = mount({
      value: '',
      label: '',
      'copied-label': COPIED,
      'fallback-label': FALLBACK,
    });
    const { button } = parts(element);

    button.click();
    await flush();

    expect(writeText).not.toHaveBeenCalled();
    expect(button.hasAttribute('aria-label')).toBe(false);
  });
});
