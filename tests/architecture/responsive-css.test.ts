/**
 * Mobile first is a rule, not a hope (AGENTS.md §4.1, #367): the phone layout must not change when
 * desktop support lands. Every use of the tablet/desktop column width (`--screen-max`) has to sit
 * inside one of the two documented breakpoints, so no responsive rule can leak below 48rem.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const pwaSource = join(root, 'apps/pwa/src');
const BREAKPOINT = /@media[^{]*\(\s*min-width:\s*(48|64)rem\s*\)/;

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return cssFiles(path);
    return path.endsWith('.css') ? [path] : [];
  });
}

/** Uses of `var(--screen-max…)` that are not nested in a tablet/desktop media query. */
function unguardedUses(css: string): number[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
  const stack: string[] = [];
  const found: number[] = [];
  let prelude = '';
  let line = 1;
  for (let i = 0; i < source.length; i += 1) {
    const char = source.charAt(i);
    if (char === '\n') line += 1;
    if (char === '{') {
      stack.push(prelude.trim());
      prelude = '';
    } else if (char === '}') {
      stack.pop();
      prelude = '';
    } else if (char === ';') {
      prelude = '';
    } else {
      prelude += char;
    }
    if (source.startsWith('var(--screen-max', i) && !stack.some((p) => BREAKPOINT.test(p))) {
      found.push(line);
    }
  }
  return found;
}

describe('responsive CSS', () => {
  it('detects an unguarded use and accepts a guarded one (control)', () => {
    expect(unguardedUses('.a { max-inline-size: var(--screen-max); }')).toEqual([1]);
    expect(
      unguardedUses('@media (min-width: 48rem) {\n .a { max-inline-size: var(--screen-max); } }'),
    ).toEqual([]);
    expect(unguardedUses('@media (min-width: 30rem) { .a { inline-size: var(--screen-max); } }')).toEqual([
      1,
    ]);
  });

  it('keeps every --screen-max use inside the 48rem or 64rem breakpoint', () => {
    const offenders = cssFiles(pwaSource).flatMap((file) =>
      unguardedUses(readFileSync(file, 'utf8')).map((line) => `${relative(root, file)}:${line}`),
    );
    expect(offenders).toEqual([]);
  });
});
