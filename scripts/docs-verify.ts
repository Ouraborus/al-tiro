/**
 * Documentation drift checker for Al Tiro (`.claude/skills/docs-sync`).
 *
 * Run after every PR, from the repository root:
 *
 *   npm run docs:check        # CI gate: what is generated/checked must match the code
 *   npm run docs:counts       # re-runs the suites and rewrites the documented counts
 *   npm run docs:review       # marks docs/EVALUATION_MAP.md as reviewed against the current source tree
 *
 * `docs:check` never writes: it is safe in CI and in a dirty worktree. Errors fail the
 * command; warnings are guidance for the reviewer (e.g. the diagram provenance commit is
 * behind, or apps/packages changed since the evaluation map was reviewed).
 *
 * The checks are intentionally narrow and mechanical. Prose quality, row-by-row accuracy of
 * EVALUATION_MAP.md and diagram content are the job of the docs-sync skill, not of this script.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOpenApiDocument } from '@al-tiro/contracts';
import {
  renderEnvExample,
  renderOperationsTable,
  replaceEnvDocsBlock,
} from '../apps/api/src/main/env-docs.js';
import { verifyReadmeBlocks } from './readme-sync.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const wantCounts = argv.includes('--counts');
const wantReview = argv.includes('--review');
const write = argv.includes('--write');

const errors: string[] = [];
const warnings: string[] = [];
const fail = (message: string): void => void errors.push(message);
const warn = (message: string): void => void warnings.push(message);

const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const run = (command: string, args: readonly string[]): string =>
  execFileSync(command, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const count = (value: string): number => Number(value.replaceAll(',', ''));
/** CI checkouts are shallow by default: a cited commit may simply not be fetched. */
const isShallow = (): boolean => git('rev-parse', '--is-shallow-repository').trim() === 'true';
const hasCommit = (sha: string): boolean => {
  try {
    git('cat-file', '-e', `${sha}^{commit}`);
    return true;
  } catch {
    return false;
  }
};
/**
 * The identity of the reviewed source: the blob hashes of every tracked file under `apps` and
 * `packages`. Like the suite fingerprint it survives a squash/rebase merge, so a merged PR does
 * not invalidate the review it just made, and it changes exactly when shipped code changes.
 * It reads the index, so stage the change first (same as `docs:counts`) or the marker will not
 * match the commit.
 */
function sourceTreeFingerprint(): string {
  const listing = git('ls-files', '-s', '--', 'apps', 'packages');
  return createHash('sha256').update(listing).digest('hex').slice(0, 12);
}
/**
 * The identity of the test suite: the blob hashes of every tracked test file. Unlike a commit
 * sha, it survives squash/rebase merges and changes exactly when a test file changes.
 */
function suiteFingerprint(): string {
  const listing = git('ls-files', '-s', '--', '*.test.ts', '*.test.tsx', 'e2e/*.spec.ts');
  return createHash('sha256').update(listing).digest('hex').slice(0, 12);
}

// ---------------------------------------------------------------------------------------------
// 1. Generated documentation: OpenAPI and environment docs must match their source of truth.
// ---------------------------------------------------------------------------------------------
{
  const expectedOpenApi = `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`;
  if (read('docs/api/openapi.json') !== expectedOpenApi) {
    fail('docs/api/openapi.json is stale. Run `npm run openapi` (it is generated from packages/contracts).');
  }
}

{
  const expectedEnv = renderEnvExample();
  if (read('.env.example') !== expectedEnv) {
    fail('.env.example is stale. Run `npm run env:docs` (it is generated from the config schema).');
  }
  const operations = read('docs/OPERATIONS.md');
  const expectedOperations = replaceEnvDocsBlock(operations, renderOperationsTable());
  if (expectedOperations === null) {
    fail('docs/OPERATIONS.md is missing the <!-- env-docs:start --> / <!-- env-docs:end --> markers.');
  } else if (operations !== expectedOperations) {
    fail('docs/OPERATIONS.md environment table is stale. Run `npm run env:docs`.');
  }
}

// ---------------------------------------------------------------------------------------------
// 2. ADRs: numbered files, unique numbers, titles that agree, and references that resolve.
// ---------------------------------------------------------------------------------------------
const adrDir = join(root, 'docs/adr');
const adrFiles = readdirSync(adrDir).filter((file) => file.endsWith('.md'));
const adrNumbers = new Map<string, string>();
for (const file of adrFiles) {
  const match = /^(\d{4})-[a-z0-9-]+\.md$/.exec(file);
  if (!match) {
    fail(`docs/adr/${file} must be named NNNN-title.md.`);
    continue;
  }
  const number = match[1];
  if (adrNumbers.has(number)) {
    fail(`ADR number ${number} is duplicated: docs/adr/${adrNumbers.get(number)} and docs/adr/${file}.`);
  }
  adrNumbers.set(number, file);
  const title = /^# ADR-(\d{4})\b/.exec(read(`docs/adr/${file}`));
  if (title === null) {
    fail(`docs/adr/${file} must start with "# ADR-${number} — <title>".`);
  } else if (title[1] !== number) {
    fail(`docs/adr/${file} is titled ADR-${title[1]} but its filename says ${number}.`);
  }
}

// ---------------------------------------------------------------------------------------------
// 3. Markdown links resolve, both in docs and in the READMEs.
// ---------------------------------------------------------------------------------------------
function markdownFiles(): string[] {
  const files = new Set<string>(['README.md', 'AGENTS.md', 'DESIGN.md']);
  if (existsSync(join(root, 'README.es.md'))) files.add('README.es.md');
  for (const app of readdirSync(join(root, 'apps'))) {
    const path = `apps/${app}/README.md`;
    if (existsSync(join(root, path))) files.add(path);
  }
  for (const pkg of readdirSync(join(root, 'packages'))) {
    const path = `packages/${pkg}/README.md`;
    if (existsSync(join(root, path))) files.add(path);
  }
  const walk = (relative: string): void => {
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      const path = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.md')) files.add(path);
    }
  };
  walk('docs');
  return [...files];
}

const LINK = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
for (const file of markdownFiles()) {
  const lines = read(file).split('\n');
  let fenced = false;
  lines.forEach((line, index) => {
    if (line.trimStart().startsWith('```')) fenced = !fenced;
    if (fenced || line.includes('docs:ignore-link')) return;
    for (const match of line.matchAll(LINK)) {
      const raw = match[1]?.replace(/^<|>$/g, '') ?? '';
      if (raw === '' || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(raw)) continue;
      const target = raw.split('#')[0];
      if (target === '' || target.includes('<') || target.includes('{{')) continue;
      const resolved = resolve(dirname(join(root, file)), decodeURIComponent(target));
      if (!existsSync(resolved)) {
        fail(`${file}:${index + 1} links to a missing path: ${raw}`);
      }
    }
  });
}

// References to ADRs from prose: "ADR-0015" and links to adr/NNNN-*.md must resolve.
for (const file of markdownFiles()) {
  const text = read(file);
  for (const match of text.matchAll(/adr\/(\d{4}-[a-z0-9-]+\.md)/g)) {
    if (!existsSync(join(adrDir, match[1] ?? ''))) {
      fail(`${file} links to a missing ADR: docs/adr/${match[1]}`);
    }
  }
  for (const match of text.matchAll(/\bADR-(\d{4})\b/g)) {
    if (!adrNumbers.has(match[1] ?? '')) {
      fail(`${file} mentions ADR-${match[1]} but docs/adr has no such decision record.`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// 4. Diagrams: the README lists what exists, and its provenance commit exists.
// ---------------------------------------------------------------------------------------------
{
  const diagramsDir = join(root, 'docs/diagrams');
  const readme = read('docs/diagrams/README.md');
  const listed = new Set<string>();
  for (const match of readme.matchAll(/\]\(([a-z0-9-]+\.html)\)/g)) listed.add(match[1] ?? '');
  const present = readdirSync(diagramsDir).filter((file) => file.endsWith('.html'));
  for (const file of present) {
    if (!listed.has(file)) fail(`docs/diagrams/${file} is not listed in docs/diagrams/README.md.`);
  }
  for (const file of listed) {
    if (!existsSync(join(diagramsDir, file)))
      fail(`docs/diagrams/README.md lists a missing diagram: ${file}`);
  }
  const provenance = /commit `([0-9a-f]{7,40})`/.exec(readme)?.[1];
  if (provenance === undefined) {
    warn('docs/diagrams/README.md does not state the commit the diagrams were generated from.');
  } else {
    if (!hasCommit(provenance)) {
      if (isShallow()) {
        warn(
          `diagrams were generated at ${provenance.slice(0, 7)}; this is a shallow clone, so the ` +
            'provenance freshness cannot be checked here (CI fetches the full history).',
        );
      } else {
        fail(`docs/diagrams/README.md cites commit ${provenance}, which is not in this repository.`);
      }
    }
    try {
      const behind = Number(git('rev-list', '--count', `${provenance}..HEAD`).trim());
      if (behind > 0) {
        const changed = git('diff', '--name-only', provenance, 'HEAD', '--', 'apps', 'packages')
          .trim()
          .split('\n')
          .filter(Boolean).length;
        // Docs-only commits after the provenance commit are harmless: only source changes can
        // make a diagram's facts stale.
        if (changed > 0) {
          warn(
            `diagrams were generated at ${provenance.slice(0, 7)}, ${behind} commits behind HEAD ` +
              `(${changed} source files changed): review whether the topology/flow/ERD changed; ` +
              'regenerate with the archify skill and update the provenance line.',
          );
        }
      }
    } catch {
      if (!isShallow()) {
        fail(`docs/diagrams/README.md cites commit ${provenance}, which is not in this repository.`);
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// 4b. READMEs: language switch, architecture-diagram navigation and bilingual parity. The blocks
// are generated by scripts/readme-sync.ts from docs/diagrams/diagrams.json, the provenance line in
// docs/diagrams/README.md and the static exports under docs/diagrams/export/.
// ---------------------------------------------------------------------------------------------
{
  const readmes = verifyReadmeBlocks();
  for (const error of readmes.errors) fail(error);
  for (const warning of readmes.warnings) warn(warning);
}

// ---------------------------------------------------------------------------------------------
// 5. Documented counts: measured from the suites, never hand-waved.
// ---------------------------------------------------------------------------------------------
const EVALUATION_MAP = 'docs/EVALUATION_MAP.md';
const REVIEWED = /Last reviewed: (\d{4}-\d{2}-\d{2}), source tree `([0-9a-f]{12})`/;
const COUNTS =
  /Counted on (\d{4}-\d{2}-\d{2}) \(suite fingerprint `([0-9a-f]{12})`\): \*\*([\d,]+) Vitest tests in ([\d,]+) files\*\*/;
const PLAYWRIGHT = /and \*\*([\d,]+) Playwright tests in ([\d,]+) spec files\*\*/;

let documented: { date: string; fingerprint: string; tests: number; files: number } | null = null;
let documentedPlaywright: { tests: number; files: number } | null = null;
{
  const map = read(EVALUATION_MAP);
  const review = REVIEWED.exec(map);
  if (review === null) {
    fail('docs/EVALUATION_MAP.md must say "Last reviewed: YYYY-MM-DD, source tree `<fingerprint>`".');
  } else {
    const reviewedTree = review[2] ?? '';
    const currentTree = sourceTreeFingerprint();
    // The tree, not a commit: the same source content has the same fingerprint before and after a
    // squash merge, so a merged PR does not warn about the change it just reviewed (#250).
    if (reviewedTree !== currentTree) {
      warn(
        `docs/EVALUATION_MAP.md was last reviewed against source tree ${reviewedTree}; ` +
          `apps/packages are now ${currentTree}. Re-read the rows, update any stale evidence, ` +
          'then stage the change and run `npm run docs:review`.',
      );
    }
  }

  const counts = COUNTS.exec(map);
  const playwright = PLAYWRIGHT.exec(map);
  if (counts === null) {
    fail('docs/EVALUATION_MAP.md is missing the "Counted on ... **N Vitest tests in M files**" sentence.');
  } else {
    documented = {
      date: counts[1] ?? '',
      fingerprint: counts[2] ?? '',
      tests: count(counts[3] ?? '0'),
      files: count(counts[4] ?? '0'),
    };
  }
  if (playwright === null) {
    fail('docs/EVALUATION_MAP.md is missing the "**N Playwright tests in M spec files**" sentence.');
  } else {
    documentedPlaywright = {
      tests: count(playwright[1] ?? '0'),
      files: count(playwright[2] ?? '0'),
    };
  }
}

/** Vitest files come from `vitest list --filesOnly`, which never needs a full run. */
function vitestFiles(): number {
  const output = run('npx', ['vitest', 'list', '--filesOnly']);
  return output.split('\n').filter((line) => line.trim() !== '').length;
}

/** Playwright prints one "Total: N tests in M files" line, no browser needed. */
function playwrightTotals(): { tests: number; files: number } {
  const output = run('npx', ['playwright', 'test', '--list']);
  const totals = output.match(/Total: (\d+) tests? in (\d+) files?/);
  if (totals === null) throw new Error('Could not parse `playwright test --list` output.');
  return { tests: Number(totals[1]), files: Number(totals[2]) };
}

/** The full Vitest case count needs a real run; only `--counts` pays for it. */
function vitestTests(): number {
  const output = run('npx', ['vitest', 'run', '--reporter=dot']);
  // Never count a red suite: a timeout or a failed assertion must not write a partial number
  // into the map (a wrong count is worse than no count, and it would look measured).
  const summary = output
    .split('\n')
    .filter((line) => /^\s*Tests\s+/.test(line))
    .join('\n');
  if (/failed/.test(summary)) throw new Error(`the suite is not green: ${summary.trim()}`);
  const totals = summary.match(/Tests\s+([\d,]+) passed/);
  if (totals === null) throw new Error('Could not parse the Vitest summary line.');
  return count(totals[1] ?? '0');
}

let actualFiles = 0;
let actualPlaywright: { tests: number; files: number } = { tests: 0, files: 0 };
try {
  actualFiles = vitestFiles();
  actualPlaywright = playwrightTotals();
  if (documented !== null && documented.files !== actualFiles) {
    fail(
      `docs/EVALUATION_MAP.md says ${documented.files} Vitest files, the suite has ${actualFiles}. ` +
        'Run `npm run docs:counts`.',
    );
  }
  if (documentedPlaywright !== null) {
    if (
      documentedPlaywright.files !== actualPlaywright.files ||
      documentedPlaywright.tests !== actualPlaywright.tests
    ) {
      fail(
        `docs/EVALUATION_MAP.md says ${documentedPlaywright.tests} Playwright tests in ` +
          `${documentedPlaywright.files} spec files; ` +
          `\`playwright test --list\` reports ${actualPlaywright.tests} in ${actualPlaywright.files}. ` +
          'Run `npm run docs:counts`.',
      );
    }
  }
} catch (error) {
  fail(`Could not measure the suites: ${(error as Error).message}`);
}

let actualTests = 0;
/** Only overwrite the documented counts after a real, green measurement. */
let countsMeasured = false;
if (wantCounts) {
  try {
    actualTests = vitestTests();
    countsMeasured = true;
    if (documented !== null && documented.tests !== actualTests) {
      fail(
        `docs/EVALUATION_MAP.md says ${documented.tests} Vitest tests, the suite has ${actualTests}. ` +
          'Run `npm run docs:counts`.',
      );
    }
  } catch (error) {
    fail(`Could not count the Vitest tests: ${(error as Error).message}`);
  }
}

// The suite fingerprint identifies the tracked test files themselves, so any change to them
// invalidates the documented counts even when the numbers happen to match.
if (documented !== null && !isShallow()) {
  const fingerprint = suiteFingerprint();
  if (documented.fingerprint !== fingerprint) {
    fail(
      `The test suites changed since the documented count (fingerprint ` +
        `${documented.fingerprint} → ${fingerprint}). Run ` +
        '`npm run docs:counts` (it re-runs the suites and rewrites the sentence).',
    );
  }
}

// ---------------------------------------------------------------------------------------------
// 6. Optional rewrites (`--write`), used by the docs-sync skill through the npm scripts.
// ---------------------------------------------------------------------------------------------
if (write) {
  if (wantCounts && countsMeasured && documented !== null) {
    const today = new Date().toISOString().slice(0, 10);
    const fingerprint = suiteFingerprint();
    let map = read(EVALUATION_MAP);
    map = map.replace(
      COUNTS,
      `Counted on ${today} (suite fingerprint \`${fingerprint}\`): **${actualTests.toLocaleString('en-US')} Vitest tests in ${actualFiles} files**`,
    );
    map = map.replace(
      PLAYWRIGHT,
      `and **${actualPlaywright.tests} Playwright tests in ${actualPlaywright.files} spec files**`,
    );
    writeFileSync(join(root, EVALUATION_MAP), map);
    console.log(`Updated the documented counts in ${EVALUATION_MAP}.`);
  }
  if (wantReview) {
    const today = new Date().toISOString().slice(0, 10);
    // The marker is written from the index: unstaged source edits would produce a fingerprint no
    // commit ever has, so surface that instead of silently recording the wrong tree.
    if (git('diff', '--name-only', '--', 'apps', 'packages').trim() !== '') {
      warn(
        'apps/packages have unstaged changes; stage them before `npm run docs:review`, or the ' +
          'reviewed source-tree fingerprint will not match the commit.',
      );
    }
    const tree = sourceTreeFingerprint();
    const marker = `Last reviewed: ${today}, source tree \`${tree}\``;
    const map = read(EVALUATION_MAP);
    // Test the marker, not whether the text changed: reviewing an already-current tree produces
    // the same text, and that is a success, not a missing marker.
    if (!REVIEWED.test(map)) {
      fail('docs/EVALUATION_MAP.md has no "Last reviewed" marker to update.');
    } else {
      writeFileSync(join(root, EVALUATION_MAP), map.replace(REVIEWED, marker));
      console.log(`Marked ${EVALUATION_MAP} as reviewed against source tree ${tree}.`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------------------------
for (const warning of warnings) console.warn(`warning: ${warning}`);
if (errors.length > 0) {
  console.error('\nDocumentation is out of date:');
  for (const error of errors) console.error(`  - ${error}`);
  console.error('\nFix the generated files with `npm run docs:sync`, then follow .claude/skills/docs-sync.');
  process.exit(1);
}
console.log(
  warnings.length === 0
    ? 'Documentation checks passed.'
    : `Documentation checks passed with ${warnings.length} warning(s).`,
);
