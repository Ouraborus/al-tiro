/**
 * The form field every screen repeats: label, optional hint, input and optional inline error,
 * wired with `for` and `aria-describedby`. It builds the classes in `forms.css`, so a feature
 * never re-types the same markup.
 *
 * `ui/` owns no copy: the label and hint arrive from the caller (`i18n/es-MX.ts`). Validation is
 * the screen's too: it writes the error copy and decides how that message is announced, which is
 * why the error node is returned instead of being filled here.
 */
import { el } from './dom';

export interface FieldOptions {
  /** Input id; the hint and error nodes derive `${id}-hint` and `${id}-error` from it. */
  readonly id: string;
  readonly name: string;
  readonly type: HTMLInputElement['type'];
  readonly label: string;
  readonly value?: string | undefined;
  readonly hint?: string | undefined;
  /** Adds the inline error node the caller writes its message into. */
  readonly error?: boolean | undefined;
  readonly required?: boolean | undefined;
  readonly autocomplete?: AutoFill | undefined;
  readonly inputMode?: string | undefined;
  readonly minLength?: number | undefined;
  readonly maxLength?: number | undefined;
  readonly enterKeyHint?: string | undefined;
  readonly autocorrect?: 'on' | 'off' | undefined;
  readonly autocapitalize?: string | undefined;
  readonly spellcheck?: boolean | undefined;
  /** Extra feature class on the field wrapper, e.g. `'checkout__field'`. */
  readonly className?: string | undefined;
}

export interface FieldParts {
  readonly field: HTMLElement;
  readonly input: HTMLInputElement;
}

export interface FieldPartsWithError extends FieldParts {
  readonly error: HTMLElement;
}

/** Builds the field and its input; asks for the error node only when the screen needs one. */
export function createField(options: FieldOptions & { readonly error: true }): FieldPartsWithError;
export function createField(options: FieldOptions): FieldParts;
export function createField(options: FieldOptions): FieldPartsWithError | FieldParts {
  const field = el('div', options.className ? `at-field ${options.className}` : 'at-field');
  const label = el('label', 'at-field__label', options.label);
  label.htmlFor = options.id;

  const describedBy: string[] = [];
  if (options.hint !== undefined) {
    const hint = el('p', 'at-field__hint', options.hint);
    hint.id = `${options.id}-hint`;
    describedBy.push(hint.id);
    field.append(label, hint);
  } else {
    field.append(label);
  }

  const input = el('input', 'at-input');
  input.id = options.id;
  input.name = options.name;
  input.type = options.type;
  if (options.value !== undefined) input.value = options.value;
  if (options.required !== undefined) input.required = options.required;
  if (options.autocomplete !== undefined) input.autocomplete = options.autocomplete;
  if (options.inputMode !== undefined) input.inputMode = options.inputMode;
  if (options.minLength !== undefined) input.minLength = options.minLength;
  if (options.maxLength !== undefined) input.maxLength = options.maxLength;
  if (options.enterKeyHint !== undefined) input.enterKeyHint = options.enterKeyHint;
  if (options.autocorrect !== undefined) input.setAttribute('autocorrect', options.autocorrect);
  if (options.autocapitalize !== undefined) input.autocapitalize = options.autocapitalize;
  if (options.spellcheck !== undefined) input.spellcheck = options.spellcheck;
  field.append(input);

  if (options.error !== true) {
    if (describedBy.length > 0) input.setAttribute('aria-describedby', describedBy.join(' '));
    return { field, input };
  }

  const error = el('p', 'at-field__error');
  error.id = `${options.id}-error`;
  describedBy.push(error.id);
  field.append(error);
  input.setAttribute('aria-describedby', describedBy.join(' '));
  return { field, input, error };
}
