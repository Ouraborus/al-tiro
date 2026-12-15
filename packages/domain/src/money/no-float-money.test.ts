import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Guard for AGENTS.md §2.6 and ADR-0014: amounts are converted, scaled and rounded only inside
 * `packages/domain/src/money/`. Elsewhere, the patterns below are how float money creeps back in
 * (`centavos / 100`, `amount * 100`, `toFixed`, rounding centavos by hand). Use `Money`
 * (`toDecimal`, `parseDecimal`, `scale`, `forGrams`, `gramsAt`, `allocate`) instead.
 */
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SOURCES = [
  'packages/domain/src',
  'packages/contracts/src',
  'packages/testing/src',
  'apps/api/src',
  'apps/pwa/src',
  'apps/mcp/src',
];
const MONEY_DIR = 'packages/domain/src/money/';

const FORBIDDEN: readonly { pattern: RegExp; why: string }[] = [
  {
    pattern: /[*/]\s*(?:100(?![\d_.])|100\.0*\b|1e2\b)/i,
    why: 'multiplies or divides by 100 (pesos ↔ centavos)',
  },
  { pattern: /\*\s*0?\.01\b/, why: 'multiplies by 0.01 (centavos → pesos)' },
  { pattern: /\.toFixed\(/, why: 'formats a number with toFixed' },
  { pattern: /Math\.(round|floor|ceil|trunc)\([^)]*centavos/i, why: 'rounds centavos by hand' },
];

/** Not money: percentages and chart heights, reviewed one by one. */
const ALLOWED: Record<string, readonly RegExp[]> = {
  'apps/api/src/application/use-cases/metrics/get-merchant-metrics.ts': [
    /checks\.total \/ sample\.transactions\) \* 100/,
    /Math\.round\(sample\.salesCentavos \/ sample\.transactions\)/,
  ],
  'apps/pwa/src/features/merchant-metrics/merchant-metrics-view.ts': [
    /bucket\.salesCentavos \/ max\) \* 100/,
  ],
};

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });
}

describe('no float money outside Money (#151)', () => {
  it('finds no pesos/centavos conversion, toFixed or manual centavo rounding', () => {
    const findings: string[] = [];
    for (const file of SOURCES.flatMap(sourceFiles)) {
      if (file.startsWith(MONEY_DIR)) continue;
      readFileSync(join(ROOT, file), 'utf8')
        .split('\n')
        .forEach((line, index) => {
          if (line.trim().startsWith('//') || line.trim().startsWith('*')) return;
          for (const { pattern, why } of FORBIDDEN) {
            if (!pattern.test(line)) continue;
            if ((ALLOWED[file] ?? []).some((allowed) => allowed.test(line))) continue;
            findings.push(`${relative(ROOT, join(ROOT, file))}:${index + 1} ${why}: ${line.trim()}`);
          }
        });
    }
    expect(findings).toEqual([]);
  });

  it('really scans the sources', () => {
    expect(SOURCES.flatMap(sourceFiles).length).toBeGreaterThan(100);
  });
});
