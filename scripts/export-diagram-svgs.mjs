#!/usr/bin/env node
/**
 * Exports the delivered Archify diagrams to the static SVGs the READMEs embed.
 *
 *   npm run docs:export-diagrams    # only re-exports the diagrams whose HTML changed
 *   npm run docs:diagrams           # export + rewrite the README generated blocks
 *
 * Each diagram is exported twice (light and dark) with the archify skill's own Viewer download
 * path, so the README can offer a matching image under `prefers-color-scheme`. The script writes
 * `docs/diagrams/export/manifest.json` with the SHA-256 of every HTML and SVG; `npm run docs:check`
 * uses it to fail when a diagram was regenerated without refreshing its exports and README block.
 *
 * Requirements: the archify skill installed somewhere the script can find (set ARCHIFY_SKILL_DIR
 * to its directory) and Chrome/Chromium (set ARCHIFY_CHROME to a wrapper if your environment cannot
 * start Chrome's own sandbox, e.g. `exec chrome --no-sandbox "$@"`).
 *
 * This script never touches the diagrams' HTML: they are authored with the archify skill, not here.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIAGRAMS_DIR = 'docs/diagrams';
const METADATA = 'docs/diagrams/diagrams.json';
const EXPORT_DIR = 'docs/diagrams/export';
const MANIFEST = 'docs/diagrams/export/manifest.json';
const THEMES = ['light', 'dark'];

const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const readJson = (path) => JSON.parse(readFileSync(join(root, path), 'utf8'));

/** Finds the archify skill directory, or explains how to point the script at it. */
function archifySkill() {
  const candidates = [
    process.env.ARCHIFY_SKILL_DIR,
    join(homedir(), '.dsh/profiles/web/node_modules/@tt-a1i/archify-dsh/skills/archify'),
    join(homedir(), '.claude/skills/archify'),
    join(homedir(), '.config/archify/skill'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(join(candidate, 'bin/export-svg.mjs'))) return candidate;
  }
  console.error(
    'The archify skill was not found. Set ARCHIFY_SKILL_DIR to the skill directory that contains ' +
      'bin/export-svg.mjs, or regenerate nothing and leave the existing exports in place.',
  );
  process.exit(1);
}

const metadata = readJson(METADATA);
const manifest = existsSync(join(root, MANIFEST)) ? readJson(MANIFEST) : { diagrams: {} };
// Resolved lazily: a run with everything fresh must not require archify or Chrome.
let exportScript = null;
const nextManifest = { diagrams: {} };
let exported = 0;

function exportDiagram(slug, htmlPath) {
  if (exportScript === null) exportScript = join(archifySkill(), 'bin/export-svg.mjs');
  mkdirSync(join(root, EXPORT_DIR), { recursive: true });
  for (const theme of THEMES) {
    const file = `${slug}-${theme}.svg`;
    const output = join(root, EXPORT_DIR, file);
    // The Viewer's export refuses to overwrite: remove the previous artifact first.
    rmSync(output, { force: true });
    execFileSync(process.execPath, [exportScript, htmlPath, output, theme], {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env },
    });
    if (!existsSync(output)) throw new Error(`archify did not write ${file}`);
  }
  exported += 1;
}

try {
  mkdirSync(join(root, EXPORT_DIR), { recursive: true });
  for (const diagram of metadata.diagrams) {
    const htmlPath = join(root, DIAGRAMS_DIR, diagram.file);
    if (!existsSync(htmlPath)) throw new Error(`${DIAGRAMS_DIR}/${diagram.file} does not exist`);
    const htmlSha256 = sha256(htmlPath);
    const previous = manifest.diagrams[diagram.slug];
    const fresh =
      previous !== undefined &&
      previous.htmlSha256 === htmlSha256 &&
      THEMES.every((theme) => {
        const file = previous.exports?.[theme]?.file;
        return file !== undefined && existsSync(join(root, EXPORT_DIR, file));
      });
    if (!fresh) exportDiagram(diagram.slug, htmlPath);
    const exports = {};
    for (const theme of THEMES) {
      const file = `${diagram.slug}-${theme}.svg`;
      exports[theme] = { file, sha256: sha256(join(root, EXPORT_DIR, file)) };
    }
    nextManifest.diagrams[diagram.slug] = { htmlSha256, exports };
  }

  // Drop exports of diagrams that no longer exist, keep the manifest byte-stable across runs.
  const known = new Set(metadata.diagrams.map((diagram) => `${diagram.slug}`));
  for (const file of readdirSync(join(root, EXPORT_DIR))) {
    if (!file.endsWith('.svg')) continue;
    if (![...known].some((slug) => file.startsWith(`${slug}-`))) rmSync(join(root, EXPORT_DIR, file));
  }
  nextManifest.diagrams = Object.fromEntries(
    Object.entries(nextManifest.diagrams).sort(([a], [b]) => a.localeCompare(b)),
  );
  writeFileSync(join(root, MANIFEST), `${JSON.stringify(nextManifest, null, 2)}\n`);
  console.log(
    exported === 0
      ? `All ${metadata.diagrams.length} diagrams already have fresh SVG exports.`
      : `Exported ${exported} of ${metadata.diagrams.length} diagrams to ${EXPORT_DIR}/.`,
  );
} catch (error) {
  console.error(`Could not export the diagrams: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
