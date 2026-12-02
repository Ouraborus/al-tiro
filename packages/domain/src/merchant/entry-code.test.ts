import { describe, expect, it } from 'vitest';
import { EntryCode, suggestEntryCode } from './entry-code.js';

const parse = (raw: string) => EntryCode.parse(raw);

describe('EntryCode', () => {
  it('accepts the codes a shopper can read and type', () => {
    for (const code of ['demo', 'sucursal-centro', 'abc', 'a1b2c3', 'MAYUS-OK']) {
      expect(parse(code).ok).toBe(true);
    }
    const spaced = parse('  Demo  ');
    expect(spaced.ok && spaced.value.value).toBe('demo');
  });

  it('rejects anything that would break a URL or a pronounciation', () => {
    for (const code of [
      '',
      'ab',
      'con espacio',
      '-hola',
      'hola-',
      'doble--guion',
      'acentué',
      'a'.repeat(33),
    ]) {
      expect(parse(code)).toEqual({ ok: false, error: 'invalid-entry-code' });
    }
  });
});

describe('suggestEntryCode', () => {
  it('turns a store name into a readable code', () => {
    expect(suggestEntryCode('Súper Al Tiro Demo')).toBe('super-al-tiro-demo');
    expect(suggestEntryCode('  Abarrotes   La Esquina ')).toBe('abarrotes-la-esquina');
    expect(suggestEntryCode('Ñandú')).toBe('nandu');
  });

  it('never returns something the parser would reject', () => {
    for (const name of ['', '--', '¿?', 'A', '123', 'x'.repeat(80)]) {
      const suggestion = suggestEntryCode(name);
      expect(suggestEntryCode(suggestion)).toBe(suggestion);
      expect(EntryCode.parse(`${suggestion}-tienda`).ok).toBe(true);
    }
  });
});
