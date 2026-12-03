import { describe, expect, it } from 'vitest';
import { el, icon } from './dom';

describe('el', () => {
  it('builds the tag with a class and text', () => {
    const node = el('button', 'at-button at-button--primary', 'Pagar');
    expect(node.tagName).toBe('BUTTON');
    expect(node.className).toBe('at-button at-button--primary');
    expect(node.textContent).toBe('Pagar');
  });

  it('omits the class when it is empty and keeps the text optional', () => {
    const node = el('span', '', 'Hola');
    expect(node.hasAttribute('class')).toBe(false);

    const empty = el('div');
    expect(empty.className).toBe('');
    expect(empty.textContent).toBe('');
  });

  it('never parses text as HTML', () => {
    const node = el('p', '', '<strong>no</strong>');
    expect(node.children).toHaveLength(0);
    expect(node.textContent).toBe('<strong>no</strong>');
  });
});

describe('icon', () => {
  it('draws the token and hides the glyph from assistive tech', () => {
    const node = icon('scan');
    expect(node.className).toBe('at-icon');
    expect(node.style.getPropertyValue('--icon')).toBe('var(--icon-scan)');
    expect(node.getAttribute('aria-hidden')).toBe('true');
    expect(node.textContent).toBe('');
  });
});
