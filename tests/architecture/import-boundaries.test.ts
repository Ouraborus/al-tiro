/**
 * Executable architecture rules (AGENTS.md §2, docs/ARCHITECTURE.md).
 * Each case writes a throwaway file into the real source tree, lints it with the project's
 * ESLint config and asserts whether the import is allowed. Allowed cases act as controls,
 * proving a failure is caused by the boundary rule and not by an unresolved import.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { afterAll, describe, expect, it } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const eslint = new ESLint({ cwd: root });
const created: string[] = [];
const tag = `__arch_${process.pid}__`;

/** Creates a temporary file (and its folder when needed) inside the repository. */
function scratch(relativePath: string, code: string): string {
  const file = join(root, relativePath);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, code);
  // Track the outermost path segment that carries the tag, so whole scratch folders are removed.
  const segments = relativePath.split('/');
  const firstTagged = segments.findIndex((segment) => segment.includes(tag));
  created.push(segments.slice(0, firstTagged + 1).join('/'));
  return file;
}

async function violations(relativePath: string, code: string): Promise<string[]> {
  const file = scratch(relativePath, code);
  const [result] = await eslint.lintFiles([file]);
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === 'boundaries/dependencies' || m.ruleId === 'no-restricted-imports')
    .map((m) => m.ruleId ?? '');
}

afterAll(() => {
  for (const path of new Set(created)) rmSync(join(root, path), { recursive: true, force: true });
});

/** Every non-test TypeScript file under a source root. */
function sourceFiles(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.includes('__arch_')) {
        files.push(path);
      }
    }
  };
  walk(root);
  return files;
}

/**
 * Runtime imports of one file, resolved to source files inside `root`. Type-only statements
 * (`import type`, `export type`, or a braces clause made only of `type X`) are erased by the
 * compiler and do not create runtime edges (#185).
 */
function runtimeEdges(file: string, root: string, known: ReadonlySet<string>): string[] {
  const source = readFileSync(file, 'utf8');
  const statement = /(^|\n)\s*(import|export)\s+([^;]*?from\s*)?['"]([^'"]+)['"]/g;
  const edges: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = statement.exec(source))) {
    const specifier = match[4] ?? '';
    const clause = (match[3] ?? '').trim();
    const text = match[0].replace(/^\s+/, '');
    if (!specifier.startsWith('.')) continue;
    const onlyTypes =
      /^(import|export)\s+type\b/.test(text) ||
      (/^\{[^}]*\}$/.test(clause) &&
        [...clause.matchAll(/[{,]\s*([A-Za-z_$][\w$]*)/g)].every((part) => part[1] === 'type'));
    if (onlyTypes) continue;
    const base = resolve(dirname(file), specifier);
    const hit = [base, `${base}.ts`, base.replace(/\.js$/, '.ts'), join(base, 'index.ts')].find((path) =>
      known.has(resolve(path)),
    );
    if (hit) edges.push(resolve(hit));
  }
  return edges;
}

/** Folder names left when every node in a cycle has been peeled off (Kahn's algorithm). */
function foldersInCycles(files: readonly string[], root: string): string[] {
  const known = new Set(files.map((file) => resolve(file)));
  const folder = (file: string): string => relative(root, file).split('/')[0] ?? '';
  const graph = new Map<string, Set<string>>();
  const indegree = new Map<string, number>();
  const touch = (node: string): void => {
    if (!graph.has(node)) graph.set(node, new Set());
    if (!indegree.has(node)) indegree.set(node, 0);
  };
  for (const file of files) {
    const from = folder(file);
    touch(from);
    for (const target of runtimeEdges(file, root, known)) {
      const to = folder(target);
      if (to === from) continue;
      touch(to);
      if (!graph.get(from)?.has(to)) {
        graph.get(from)?.add(to);
        indegree.set(to, (indegree.get(to) ?? 0) + 1);
      }
    }
  }
  const queue = [...indegree.entries()].filter(([, degree]) => degree === 0).map(([node]) => node);
  const removed = new Set<string>();
  while (queue.length > 0) {
    const node = queue.pop() as string;
    removed.add(node);
    for (const next of graph.get(node) ?? []) {
      const degree = (indegree.get(next) ?? 0) - 1;
      indegree.set(next, degree);
      if (degree === 0) queue.push(next);
    }
  }
  return [...graph.keys()].filter((folderName) => !removed.has(folderName)).sort();
}

describe('domain purity', () => {
  it('rejects importing another workspace package', async () => {
    const v = await violations(`packages/domain/src/${tag}.ts`, `export * from '@al-tiro/contracts';\n`);
    expect(v).toContain('boundaries/dependencies');
  });

  it('rejects importing Node.js or third-party modules', async () => {
    const v = await violations(`packages/domain/src/${tag}b.ts`, `export { readFileSync } from 'node:fs';\n`);
    expect(v).toContain('no-restricted-imports');
  });
});

describe('API hexagonal layers', () => {
  it('rejects the application layer importing an adapter', async () => {
    const v = await violations(
      `apps/api/src/application/${tag}.ts`,
      `export { SystemClock } from '../adapters/system/system-clock.js';\n`,
    );
    expect(v).toContain('boundaries/dependencies');
  });

  it('rejects an adapter importing another adapter', async () => {
    const v = await violations(
      `apps/api/src/adapters/http/${tag}.ts`,
      `export { SystemClock } from '../system/system-clock.js';\n`,
    );
    expect(v).toContain('boundaries/dependencies');
  });

  it('allows an adapter to import an application port (control)', async () => {
    const v = await violations(
      `apps/api/src/adapters/system/${tag}.ts`,
      `export type { Clock } from '../../application/ports/clock.js';\n`,
    );
    expect(v).toEqual([]);
  });
});

describe('PWA feature isolation', () => {
  it('rejects a feature importing another feature', async () => {
    scratch(`apps/pwa/src/features/${tag}one/index.ts`, `export const one = 1;\n`);
    const v = await violations(
      `apps/pwa/src/features/${tag}two/index.ts`,
      `export { one } from '../${tag}one/index';\n`,
    );
    expect(v).toContain('boundaries/dependencies');
  });

  it('allows a feature to use shared layers (control)', async () => {
    const v = await violations(
      `apps/pwa/src/features/${tag}three/index.ts`,
      `export { esMX } from '../../i18n/es-MX';\n`,
    );
    expect(v).toEqual([]);
  });

  it('rejects shared UI importing copy or features', async () => {
    const v = await violations(`apps/pwa/src/ui/${tag}.ts`, `export { esMX } from '../i18n/es-MX';\n`);
    expect(v).toContain('boundaries/dependencies');
  });

  // #185: the shell must not know the screens. The entry point imports the feature registry and
  // starts the shell with it, so `src/app/**` never imports `src/features/**`.
  it('rejects the app shell importing a feature', async () => {
    scratch(`apps/pwa/src/features/${tag}screen/index.ts`, `export const screen = 1;\n`);
    const v = await violations(
      `apps/pwa/src/app/${tag}.ts`,
      `export { screen } from '../features/${tag}screen/index';\n`,
    );
    expect(v).toContain('boundaries/dependencies');
  });

  it('allows a feature to import the app shell (control)', async () => {
    const v = await violations(
      `apps/pwa/src/features/${tag}four/index.ts`,
      `export { PATHS } from '../../app/paths';\n`,
    );
    expect(v).toEqual([]);
  });
});

describe('package-level runtime cycles (#185)', () => {
  const domainRoot = join(root, 'packages/domain/src');
  const pwaRoot = join(root, 'apps/pwa/src');

  it('the domain folder graph has no runtime cycle', () => {
    // Runtime only: type-only cross-folder imports are erased and documented in the README.
    expect(foldersInCycles(sourceFiles(domainRoot), domainRoot)).toEqual([]);
  });

  it('src/app never imports src/features (the registry is imported by src/main.ts)', () => {
    const appFiles = sourceFiles(join(pwaRoot, 'app'));
    const known = new Set(sourceFiles(pwaRoot).map((file) => resolve(file)));
    const offenders = appFiles.flatMap((file) =>
      runtimeEdges(file, pwaRoot, known)
        .filter((target) => relative(pwaRoot, target).startsWith('features/'))
        .map((target) => `${relative(root, file)} -> ${relative(root, target)}`),
    );
    expect(offenders).toEqual([]);
  });
});
