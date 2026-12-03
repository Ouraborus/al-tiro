import { describe, expect, it } from 'vitest';
import { createField } from './field';

const PHONE = { id: 'phone', name: 'phone', type: 'tel', label: 'Teléfono' } as const;

describe('createField', () => {
  it('associates the label with the input using the shared classes', () => {
    const { field, input } = createField(PHONE);

    expect(field.className).toBe('at-field');
    const label = field.querySelector('label');
    expect(label?.className).toBe('at-field__label');
    expect(label?.textContent).toBe('Teléfono');
    expect(label?.htmlFor).toBe('phone');
    expect(field.querySelector('input')).toBe(input);
    expect(input.className).toBe('at-input');
    expect(input.id).toBe('phone');
    expect(input.name).toBe('phone');
    expect(input.type).toBe('tel');
  });

  it('adds the feature class to the field wrapper', () => {
    const { field } = createField({ ...PHONE, className: 'checkout__field' });
    expect(field.className).toBe('at-field checkout__field');
  });

  it('describes the input with the hint it creates', () => {
    const { field, input } = createField({ ...PHONE, hint: 'Diez dígitos, sin lada' });

    const hint = field.querySelector('.at-field__hint');
    expect(hint?.id).toBe('phone-hint');
    expect(hint?.textContent).toBe('Diez dígitos, sin lada');
    expect(input.getAttribute('aria-describedby')).toBe('phone-hint');
  });

  it('returns the error node and describes the input with hint and error', () => {
    const { field, input, error } = createField({
      ...PHONE,
      hint: 'Diez dígitos, sin lada',
      error: true,
    });

    expect(error.className).toBe('at-field__error');
    expect(error.id).toBe('phone-error');
    expect(error.textContent).toBe('');
    expect(field.lastElementChild).toBe(error);
    expect(input.getAttribute('aria-describedby')).toBe('phone-hint phone-error');
  });

  it('asks for the error node only when the caller needs one', () => {
    const { field, input } = createField({ ...PHONE, error: false });

    expect(field.querySelector('.at-field__error')).toBeNull();
    expect(input.hasAttribute('aria-describedby')).toBe(false);
  });

  it('applies the value and the input attributes it is given', () => {
    const { input } = createField({
      ...PHONE,
      value: '5512345678',
      required: true,
      autocomplete: 'tel-national',
      inputMode: 'numeric',
      minLength: 10,
      maxLength: 10,
      enterKeyHint: 'go',
      autocorrect: 'off',
      autocapitalize: 'none',
      spellcheck: false,
    });

    expect(input.value).toBe('5512345678');
    expect(input.required).toBe(true);
    expect(input.autocomplete).toBe('tel-national');
    expect(input.inputMode).toBe('numeric');
    expect(input.minLength).toBe(10);
    expect(input.maxLength).toBe(10);
    expect(input.enterKeyHint).toBe('go');
    expect(input.getAttribute('autocorrect')).toBe('off');
    expect(input.autocapitalize).toBe('none');
    expect(input.spellcheck).toBe(false);
  });
});
