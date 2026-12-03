import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineElements } from '../index';

beforeAll(() => defineElements());
afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

const mount = <T extends HTMLElement>(html: string): T => {
  document.body.innerHTML = html;
  return document.body.firstElementChild as T;
};

const createErrorState = (
  attributes: Record<string, string>,
  ...children: Node[]
): HTMLElementTagNameMap['at-error-state'] => {
  const element = document.createElement('at-error-state');
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  if (children.length > 0) element.append(...children);
  document.body.append(element);
  return element;
};

describe('<at-price>', () => {
  it('shows the split amount visually and the full amount to screen readers', () => {
    const price = mount('<at-price centavos="18640"></at-price>');
    expect(price.querySelector('[aria-hidden="true"]')?.textContent).toBe('$186.40');
    expect(price.querySelector('.at-visually-hidden')?.textContent).toBe('$186.40');
    expect(price.querySelector('.at-price__separator')?.textContent).toBe('.');
    expect(price.querySelector('.at-price__fraction')?.textContent).toBe('40');
  });

  it('updates when the amount changes and treats invalid values as zero', () => {
    const price = mount<HTMLElementTagNameMap['at-price']>('<at-price centavos="100"></at-price>');
    price.centavos = 2650;
    expect(price.querySelector('.at-visually-hidden')?.textContent).toBe('$26.50');
    price.setAttribute('centavos', 'abc');
    expect(price.querySelector('.at-visually-hidden')?.textContent).toBe('$0.00');
  });
});

describe('<at-quantity-stepper>', () => {
  const stepper = () =>
    mount<HTMLElementTagNameMap['at-quantity-stepper']>(
      '<at-quantity-stepper value="1" min="0" max="2" label="Cantidad" decrement-label="Quitar uno" increment-label="Agregar uno"></at-quantity-stepper>',
    );

  it('labels its controls with the copy it receives', () => {
    const el = stepper();
    const [minus, plus] = el.querySelectorAll('button');
    expect(minus?.getAttribute('aria-label')).toBe('Quitar uno');
    expect(plus?.getAttribute('aria-label')).toBe('Agregar uno');
    expect(el.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Cantidad');
    expect(el.querySelector('output')?.textContent).toBe('1');
  });

  it('steps within bounds, emits change and disables the button at each limit', () => {
    const el = stepper();
    const changes: number[] = [];
    el.addEventListener('change', (e) => changes.push((e as CustomEvent<{ value: number }>).detail.value));
    const [minus, plus] = el.querySelectorAll('button');

    plus?.click();
    expect(el.value).toBe(2);
    expect(plus?.disabled).toBe(true);
    plus?.click(); // at max: no change event
    minus?.click();
    minus?.click();
    expect(minus?.disabled).toBe(true);
    expect(changes).toEqual([2, 1, 0]);
  });

  it('clamps values set from outside', () => {
    const el = stepper();
    el.value = 7;
    expect(el.value).toBe(2);
    el.value = -3;
    expect(el.value).toBe(0);
  });
});

describe('<at-toast-region>', () => {
  it('is a polite live region; danger toasts are alerts', () => {
    const region = mount<HTMLElementTagNameMap['at-toast-region']>('<at-toast-region></at-toast-region>');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.show('Leche agregada', { tone: 'success' }).getAttribute('role')).toBeNull();
    expect(region.show('No pudimos leer el código', { tone: 'danger' }).getAttribute('role')).toBe('alert');
  });

  it('keeps at most two toasts and removes them after their duration', () => {
    vi.useFakeTimers();
    const region = mount<HTMLElementTagNameMap['at-toast-region']>('<at-toast-region></at-toast-region>');
    region.show('uno');
    region.show('dos');
    region.show('tres', { durationMs: 1000 });
    expect([...region.children].map((t) => t.textContent)).toEqual(['dos', 'tres']);
    vi.advanceTimersByTime(1500);
    expect([...region.children].map((t) => t.textContent)).toEqual(['dos']);
  });
});

describe('<at-bottom-sheet>', () => {
  it('enables light dismiss on its dialog, even when the dialog arrives after upgrade', () => {
    const sheet = mount<HTMLElementTagNameMap['at-bottom-sheet']>('<at-bottom-sheet></at-bottom-sheet>');
    const dialog = document.createElement('dialog');
    sheet.append(dialog);
    try {
      sheet.show();
    } catch {
      // DOM shims without showModal: preparation is what we assert here.
    }
    expect(dialog.getAttribute('closedby')).toBe('any');
  });

  it('explains a missing dialog', () => {
    const sheet = mount<HTMLElementTagNameMap['at-bottom-sheet']>('<at-bottom-sheet></at-bottom-sheet>');
    expect(() => sheet.show()).toThrow(/needs a <dialog>/);
  });
});

describe('<at-error-state>', () => {
  it('renders the heading, the body and the default icon as an alert', () => {
    const state = createErrorState({
      heading: 'No pudimos cobrar',
      body: 'Revisa tu conexión e intenta de nuevo.',
    });
    const heading = state.querySelector('.at-error__heading');
    const glyph = state.querySelector<HTMLElement>('.at-error__icon .at-icon');

    expect(state.getAttribute('role')).toBe('alert');
    expect(heading?.tagName).toBe('H2');
    expect(heading?.getAttribute('tabindex')).toBe('-1');
    expect(heading?.textContent).toBe('No pudimos cobrar');
    expect(state.querySelector('.at-error__body')?.textContent).toBe(
      'Revisa tu conexión e intenta de nuevo.',
    );
    expect(glyph?.getAttribute('aria-hidden')).toBe('true');
    expect(glyph?.style.getPropertyValue('--icon')).toBe('var(--icon-warning)');
  });

  it('renders the requested heading level and focuses it without scrolling', () => {
    const state = createErrorState({ heading: 'No pudimos cobrar', 'heading-level': '1' });
    const heading = state.querySelector<HTMLElement>('.at-error__heading');

    expect(heading?.tagName).toBe('H1');
    state.focusHeading();
    expect(document.activeElement).toBe(heading);
  });

  it('carries the tone as a modifier class, danger by default', () => {
    const section = (state: HTMLElement): Element | null => state.querySelector('.at-error');

    expect(section(createErrorState({ heading: 'A' }))?.classList.contains('at-error--danger')).toBe(true);
    expect(
      section(createErrorState({ heading: 'B', tone: 'warning' }))?.classList.contains('at-error--warning'),
    ).toBe(true);
    expect(
      section(createErrorState({ heading: 'C', tone: 'info' }))?.classList.contains('at-error--info'),
    ).toBe(true);
    expect(
      section(createErrorState({ heading: 'D', tone: 'loud' }))?.classList.contains('at-error--danger'),
    ).toBe(true);
  });

  it('updates the text, the icon and the tone in place without rebuilding the extra children', () => {
    const state = createErrorState({ heading: 'No pudimos cobrar' });
    const action = document.createElement('button');
    action.className = 'at-error__action';
    action.textContent = 'Reintentar';
    state.append(action);
    const extra = state.extra;

    state.setAttribute('heading', 'Se venció tu visita');
    state.setAttribute('body', 'Vuelve a entrar a la tienda.');
    state.setAttribute('icon', 'clock');
    state.setAttribute('tone', 'warning');

    expect(state.querySelector('.at-error__heading')?.textContent).toBe('Se venció tu visita');
    expect(state.querySelector('.at-error__body')?.textContent).toBe('Vuelve a entrar a la tienda.');
    expect(state.querySelector<HTMLElement>('.at-icon')?.style.getPropertyValue('--icon')).toBe(
      'var(--icon-clock)',
    );
    expect(state.querySelector('.at-error')?.classList.contains('at-error--warning')).toBe(true);
    expect(state.extra).toBe(extra);
    expect(extra.querySelector('.at-error__action')).toBe(action);
    expect(state.querySelectorAll('.at-error__extra').length).toBe(1);
  });

  it('replaces the heading when the level changes, keeping focus and the extra children', () => {
    const state = createErrorState({ heading: 'No pudimos cobrar' });
    const action = document.createElement('button');
    state.append(action);
    state.focusHeading();

    state.setAttribute('heading-level', '1');

    const heading = state.querySelector<HTMLElement>('.at-error__heading');
    expect(heading?.tagName).toBe('H1');
    expect(heading?.textContent).toBe('No pudimos cobrar');
    expect(document.activeElement).toBe(heading);
    expect(state.extra.contains(action)).toBe(true);
    expect(state.querySelectorAll('.at-error').length).toBe(1);
  });

  it('adopts children that existed before the connect and keeps them across a reconnect', () => {
    const action = document.createElement('button');
    action.className = 'at-error__action';
    action.textContent = 'Reintentar';
    const state = createErrorState({ heading: 'No pudimos cobrar' }, action);

    expect(state.querySelector('.at-error__extra')?.contains(action)).toBe(true);

    state.remove();
    document.body.append(state);

    expect(state.querySelectorAll('.at-error').length).toBe(1);
    expect(state.querySelector('.at-error__heading')?.textContent).toBe('No pudimos cobrar');
    expect(state.querySelector('.at-error__extra')?.contains(action)).toBe(true);
  });

  it('adopts children the parser appends after the connect', async () => {
    const state = mount<HTMLElementTagNameMap['at-error-state']>(
      '<at-error-state heading="No pudimos cobrar"><button class="late">Reintentar</button></at-error-state>',
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state.querySelector('.at-error__extra .late')).not.toBeNull();
  });

  it('re-emits retry once per reconnect and stops after disconnecting', () => {
    const state = createErrorState({ heading: 'No pudimos cobrar', 'retry-on-online': '' });
    const retries: Event[] = [];
    const onRetry = (event: Event): void => {
      retries.push(event);
    };
    document.body.addEventListener('retry', onRetry);

    window.dispatchEvent(new Event('online'));
    expect(retries.length).toBe(1);
    expect(retries[0]?.target).toBe(state);
    expect(retries[0]?.bubbles).toBe(true);

    state.remove();
    window.dispatchEvent(new Event('online'));
    expect(retries.length).toBe(1);
    document.body.removeEventListener('retry', onRetry);
  });

  it('omits the body paragraph when there is no body attribute', () => {
    const state = createErrorState({ heading: 'No pudimos cobrar' });
    expect(state.querySelector('.at-error__body')).toBeNull();

    state.setAttribute('body', 'Intenta de nuevo.');
    expect(state.querySelector('.at-error__body')?.textContent).toBe('Intenta de nuevo.');

    state.removeAttribute('body');
    expect(state.querySelector('.at-error__body')).toBeNull();
  });
});

describe('defineElements', () => {
  it('is idempotent', () => {
    expect(() => defineElements()).not.toThrow();
  });
});
