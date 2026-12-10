import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Executable rule: the API has one composition root, and everything that looks like product
 * surface must be reachable from the process entry points: `server.ts` and the composition root
 * it imports, plus the operator's admin command (`admin-cli.ts`, #359), a separate process with its
 * own minimal wiring. Seeding every file under `main/` would make each wiring module (and the adapters it
 * constructs) its own root, so an orphaned module would go unnoticed (#184, #189).
 *
 * A use case or adapter that nothing wires is dead code presented as a feature: a reader cannot
 * tell whether it is done, `docs/OPERATIONS.md` can describe operations nobody can invoke, and
 * every refactor has to keep it green. Test doubles belong next to the tests (or in
 * `@al-tiro/testing`), never under `apps/api/src/adapters`, where they read as production wiring.
 */

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Every non-test `.ts` file under `dir`, as absolute paths. */
function typescriptFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return typescriptFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
  });
}

/**
 * Relative module specifiers of a source file, resolved to the `.ts` file they mean. The repo uses
 * the NodeNext convention (`./file.js` in TypeScript), so the extension is mapped back.
 */
function importsOf(file: string): string[] {
  const source = readFileSync(file, 'utf8')
    // A type-only import/export cannot construct or call anything, so it does not make a module
    // wired: drop those statements before looking for real reference edges.
    .replace(/\b(?:import|export)\s+type\b[\s\S]*?from\s*['"][^'"]+['"];?/g, '');
  const specifiers = [...source.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.[^'"]+\.js)['"]/g)];
  return specifiers.map((match) => resolve(dirname(file), (match[1] ?? '').replace(/\.js$/, '.ts')));
}

/** Files reachable from the composition roots by following relative imports, transitively. */
function reachable(files: readonly string[]): Set<string> {
  const seen = new Set<string>();
  const pending = [...files];
  while (pending.length > 0) {
    const file = pending.pop();
    if (!file || seen.has(file)) continue;
    seen.add(file);
    pending.push(...importsOf(file));
  }
  return seen;
}

const mainDir = resolve(root, 'apps/api/src/main');
const wired = reachable([
  join(mainDir, 'server.ts'),
  join(mainDir, 'composition-root.ts'),
  join(mainDir, 'admin-cli.ts'),
]);
const unreachableIn = (dir: string): string[] =>
  typescriptFiles(resolve(root, dir))
    .filter((file) => !wired.has(file))
    .map((file) => relative(root, file))
    .sort();

describe('reachable from the composition root', () => {
  it('has no unreachable use case', () => {
    // Use cases are classes; plain type/helper modules (app-result.ts) are not surface of their
    // own and are reached through the class that imports them.
    const useCases = typescriptFiles(resolve(root, 'apps/api/src/application/use-cases'))
      .filter((file) => /export\s+class\s+\w+/.test(readFileSync(file, 'utf8')))
      .filter((file) => !wired.has(file))
      .map((file) => relative(root, file))
      .sort();
    expect(useCases).toEqual([]);
  });

  it('has no unreachable adapter (test doubles do not live under adapters)', () => {
    expect(unreachableIn('apps/api/src/adapters')).toEqual([]);
  });
});
