/**
 * Executable architecture rules (AGENTS.md §2, docs/ARCHITECTURE.md).
 * Each case writes a throwaway file into the real source tree, lints it with the project's
 * ESLint config and asserts whether the import is allowed. Allowed cases act as controls,
 * proving a failure is caused by the boundary rule and not by an unresolved import.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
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
});
