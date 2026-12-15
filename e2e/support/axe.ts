import { expect, type Page } from '@playwright/test';
import { createRequire } from 'node:module';

/**
 * Accessibility checks with axe-core, scoped to one part of a screen. The repository's audit
 * target is WCAG 2.2 AA, so the rule tags below are the six WCAG levels axe implements (A and AA
 * for 2.0, 2.1 and 2.2). Best-practice rules are deliberately left out: they are advisory, not
 * what the product promises (AGENTS.md §4.7).
 *
 * `axe.min.js` is injected into the page on demand instead of being bundled into the app: it is
 * test tooling only and never reaches the PWA's JavaScript budget.
 */
export const WCAG22AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'] as const;

const require = createRequire(import.meta.url);
const AXE_SCRIPT = require.resolve('axe-core/axe.min.js');

/** One axe violation, flattened to the fields a failure report needs: rule, impact and target. */
export interface AxeViolation {
  readonly id: string;
  readonly impact: string | null;
  readonly help: string;
  readonly targets: readonly string[];
}

interface AxeNodeResult {
  target: (string | string[])[];
  failureSummary?: string;
}

interface AxeRunResult {
  violations: {
    id: string;
    impact: string | null;
    help: string;
    nodes: AxeNodeResult[];
  }[];
}

interface AxeGlobal {
  run(
    context: string,
    options: { runOnly: { type: 'tag'; values: string[] }; resultTypes: string[] },
  ): Promise<AxeRunResult>;
}

/** Runs axe-core on `selector` (a CSS selector in the light DOM) and returns its violations. */
export const runAxe = async (
  page: Page,
  selector: string,
  tags: readonly string[] = WCAG22AA_TAGS,
): Promise<AxeViolation[]> => {
  const injected = await page.evaluate(
    () => typeof (window as unknown as { axe?: unknown }).axe !== 'undefined',
  );
  if (!injected) await page.addScriptTag({ path: AXE_SCRIPT });

  const result = await page.evaluate(
    async ({ selector: target, tags: values }) => {
      const axe = (window as unknown as { axe: AxeGlobal }).axe;
      return axe.run(target, {
        runOnly: { type: 'tag', values: [...values] },
        resultTypes: ['violations'],
      });
    },
    { selector, tags },
  );

  return result.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    targets: violation.nodes.map((node) => node.target.flat().join(' ')),
  }));
};

/**
 * Asserts that `selector` has no axe violations under the WCAG 2.2 AA tags. On failure the message
 * lists every rule with its impact and the elements it points at, so the report is actionable.
 */
export const expectNoAxeViolations = async (
  page: Page,
  selector: string,
  tags: readonly string[] = WCAG22AA_TAGS,
): Promise<void> => {
  const violations = await runAxe(page, selector, tags);
  const report = violations
    .map(
      (violation) =>
        `  - ${violation.id} (${violation.impact ?? 'unknown impact'}): ${violation.help} → ${violation.targets.join(', ')}`,
    )
    .join('\n');
  expect(violations, `axe violations in ${selector}:\n${report}`).toEqual([]);
};
