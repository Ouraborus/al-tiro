/**
 * Keeps the two READMEs in sync with the architecture diagrams.
 *
 *   npm run docs:readme    # rewrite the generated blocks in README.md and README.es.md
 *   npm run docs:check     # verify them (docs-verify imports verifyReadmeBlocks)
 *
 * Two blocks are generated, never hand-edited:
 *
 * - the language switch at the top of both READMEs, so each one always links to the other;
 * - the "Architecture diagrams" navigation, built from `docs/diagrams/diagrams.json` (manual,
 *   bilingual metadata), `docs/diagrams/README.md` (generation date and provenance commit) and
 *   the static SVG exports in `docs/diagrams/export/` (written by `scripts/export-diagram-svgs.mjs`).
 *
 * Adding, removing or regenerating a diagram therefore changes what this script renders; CI runs
 * the verifier through `npm run docs:check`, so a README that was not regenerated fails instead of
 * pointing judges at a stale diagram.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const README = { en: 'README.md', es: 'README.es.md' } as const;
type Locale = keyof typeof README;

const DIAGRAMS_DIR = 'docs/diagrams';
const METADATA = 'docs/diagrams/diagrams.json';
const DIAGRAMS_README = 'docs/diagrams/README.md';
const EXPORT_DIR = 'docs/diagrams/export';
const EXPORT_MANIFEST = 'docs/diagrams/export/manifest.json';

const LANGUAGE_BLOCK = { start: '<!-- language:start -->', end: '<!-- language:end -->' };
const DIAGRAMS_BLOCK = { start: '<!-- diagrams:start -->', end: '<!-- diagrams:end -->' };

const TYPES = [
  'architecture',
  'workflow',
  'sequence',
  'lifecycle',
  'ERD',
  'class',
  'tree',
  'timeline',
  'waterfall',
  'dataflow',
] as const;
type DiagramType = (typeof TYPES)[number];

const TYPE_LABEL: Record<DiagramType, Record<Locale, string>> = {
  architecture: { en: 'architecture', es: 'arquitectura' },
  workflow: { en: 'workflow', es: 'flujo' },
  sequence: { en: 'sequence', es: 'secuencia' },
  lifecycle: { en: 'lifecycle', es: 'ciclo de vida' },
  ERD: { en: 'ERD', es: 'ERD' },
  class: { en: 'class', es: 'clases' },
  tree: { en: 'tree', es: 'árbol' },
  timeline: { en: 'timeline', es: 'línea de tiempo' },
  waterfall: { en: 'waterfall', es: 'cascada' },
  dataflow: { en: 'dataflow', es: 'flujo de datos' },
};

interface DiagramText {
  title: string;
  summary: string;
  alt: string;
}
interface DiagramEntry {
  slug: string;
  file: string;
  type: DiagramType;
  en: DiagramText;
  es: DiagramText;
}
interface DiagramMetadata {
  /** Where the interactive `.html` viewers are published (GitHub Pages). No trailing slash. */
  viewerBaseUrl: string;
  hero: string;
  diagrams: DiagramEntry[];
}
interface ExportFile {
  file: string;
  sha256: string;
}
interface ExportManifest {
  diagrams: Record<string, { htmlSha256: string; exports: { light: ExportFile; dark: ExportFile } }>;
}

interface Check {
  errors: string[];
  warnings: string[];
}

const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const exists = (path: string): boolean => existsSync(join(root, path));
const sha256 = (path: string): string =>
  createHash('sha256')
    .update(readFileSync(join(root, path)))
    .digest('hex');

/** `Generated on 2026-12-07 from commit \`629a7c8...\`` — the single provenance line. */
function provenance(): { date: string; commit: string } | null {
  if (!exists(DIAGRAMS_README)) return null;
  const match = /Generated on (\d{4}-\d{2}-\d{2}) from commit `([0-9a-f]{7,40})`/.exec(read(DIAGRAMS_README));
  return match === null ? null : { date: match[1] ?? '', commit: match[2] ?? '' };
}

function metadata(): DiagramMetadata {
  return JSON.parse(read(METADATA)) as DiagramMetadata;
}

function manifest(): ExportManifest | null {
  return exists(EXPORT_MANIFEST) ? (JSON.parse(read(EXPORT_MANIFEST)) as ExportManifest) : null;
}

function htmlFiles(): string[] {
  return readdirSync(join(root, DIAGRAMS_DIR))
    .filter((file) => file.endsWith('.html'))
    .sort();
}

function languageSwitcher(locale: Locale): string {
  return locale === 'en' ? '**English** · [Español](README.es.md)' : '[English](README.md) · **Español**';
}

function diagramSection(locale: Locale, data: DiagramMetadata): string {
  const source = provenance();
  const viewer = data.viewerBaseUrl;
  const hero = data.diagrams.find((diagram) => diagram.slug === data.hero);
  const lines: string[] = [];
  if (hero !== undefined) {
    const alt = hero[locale].alt.replaceAll('"', '&quot;');
    lines.push(
      '<picture>',
      `  <source media="(prefers-color-scheme: dark)" srcset="${EXPORT_DIR}/${hero.slug}-dark.svg">`,
      `  <img src="${EXPORT_DIR}/${hero.slug}-light.svg" alt="${alt}">`,
      '</picture>',
      '',
    );
  }
  if (source !== null) {
    lines.push(
      locale === 'en'
        ? `*Generated on ${source.date} from commit \`${source.commit.slice(0, 7)}\`; every node cites the repository file and line range it was verified against.*`
        : `*Generados el ${source.date} desde el commit \`${source.commit.slice(0, 7)}\`; cada nodo cita el archivo y las líneas del repositorio contra los que se verificó.*`,
      '',
    );
  }
  lines.push(
    locale === 'en'
      ? '| Diagram | Type | What it answers | Static SVG |'
      : '| Diagrama | Tipo | Qué responde | SVG estático |',
    '|---|---|---|---|',
  );
  for (const diagram of data.diagrams) {
    const text = diagram[locale];
    const light = `${EXPORT_DIR}/${diagram.slug}-light.svg`;
    const dark = `${EXPORT_DIR}/${diagram.slug}-dark.svg`;
    lines.push(
      `| [${text.title}](${viewer}/${diagram.file}) | ${TYPE_LABEL[diagram.type][locale]} | ${text.summary} | [light](${light}) · [dark](${dark}) |`,
    );
  }
  return lines.join('\n');
}

/** Replaces one marked block; returns null when the markers are missing or duplicated. */
function replaceBlock(text: string, block: { start: string; end: string }, content: string): string | null {
  const start = text.indexOf(block.start);
  const end = text.indexOf(block.end);
  if (start === -1 || end === -1 || end < start) return null;
  if (text.indexOf(block.start, start + 1) !== -1 || text.indexOf(block.end, end + 1) !== -1) {
    return null;
  }
  return `${text.slice(0, start + block.start.length)}\n${content}\n${text.slice(end)}`;
}

function blockOf(text: string, block: { start: string; end: string }): string | null {
  const start = text.indexOf(block.start);
  const end = text.indexOf(block.end);
  if (start === -1 || end === -1 || end < start) return null;
  return text.slice(start + block.start.length, end).trim();
}

/** Relative link and image targets, used to prove the two READMEs point at the same evidence. */
function relativeTargets(text: string): Set<string> {
  const targets = new Set<string>();
  const add = (raw: string): void => {
    const value = raw.trim().replace(/^<|>$/g, '');
    if (value === '' || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(value)) return;
    targets.add(value.replace(/^\.\//, '').split('#')[0] ?? value);
  };
  for (const match of text.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) add(match[1] ?? '');
  for (const match of text.matchAll(/\b(?:src|href)="([^"]+)"/g)) add(match[1] ?? '');
  for (const match of text.matchAll(/\bsrcset="([^"]+)"/g)) {
    for (const candidate of (match[1] ?? '').split(',')) add(candidate.trim().split(/\s+/)[0] ?? '');
  }
  return targets;
}

export function verifyReadmeBlocks(): Check {
  const { errors, warnings } = { errors: [] as string[], warnings: [] as string[] };
  const fail = (message: string): void => void errors.push(message);
  const warn = (message: string): void => void warnings.push(message);

  if (!exists(METADATA)) {
    fail(`${METADATA} is missing: it maps every diagram to its bilingual title, summary and alt text.`);
    return { errors, warnings };
  }
  let data: DiagramMetadata;
  try {
    data = metadata();
  } catch (error) {
    fail(`${METADATA} is not valid JSON: ${(error as Error).message}`);
    return { errors, warnings };
  }

  // 1. The manifest is complete and the diagram inventory is exactly what is on disk.
  const files = htmlFiles();
  const byFile = new Map(data.diagrams.map((diagram) => [diagram.file, diagram]));
  for (const file of files) {
    if (!byFile.has(file)) {
      fail(
        `${DIAGRAMS_DIR}/${file} has no entry in ${METADATA} (add its bilingual title, summary and alt text).`,
      );
    }
  }
  const slugs = new Set<string>();
  for (const diagram of data.diagrams) {
    if (slugs.has(diagram.slug)) fail(`${METADATA} lists ${diagram.slug} twice.`);
    slugs.add(diagram.slug);
    if (!exists(`${DIAGRAMS_DIR}/${diagram.file}`)) {
      fail(`${METADATA} lists ${diagram.file}, which does not exist in ${DIAGRAMS_DIR}.`);
    }
    if (!TYPES.includes(diagram.type)) {
      fail(`${METADATA}: ${diagram.slug} has unknown type "${String(diagram.type)}".`);
    }
    for (const locale of ['en', 'es'] as const) {
      for (const field of ['title', 'summary', 'alt'] as const) {
        if (typeof diagram[locale]?.[field] !== 'string' || diagram[locale][field].trim() === '') {
          fail(`${METADATA}: ${diagram.slug}.${locale}.${field} is empty.`);
        }
      }
    }
  }
  if (!slugs.has(data.hero)) fail(`${METADATA}: hero "${data.hero}" is not one of the diagrams.`);
  if (
    typeof data.viewerBaseUrl !== 'string' ||
    !/^https:\/\/[^\s]+$/.test(data.viewerBaseUrl) ||
    data.viewerBaseUrl.endsWith('/')
  ) {
    fail(`${METADATA}: viewerBaseUrl must be an https URL without a trailing slash (the GitHub Pages site).`);
  }

  // 2. The static exports are fresh: the HTML and both SVGs recorded in the manifest still match.
  const exported = manifest();
  if (exported === null) {
    fail(`${EXPORT_MANIFEST} is missing. Run \`npm run docs:diagrams\` to export the diagrams.`);
  } else {
    for (const diagram of data.diagrams) {
      const entry = exported.diagrams[diagram.slug];
      if (entry === undefined) {
        fail(`${EXPORT_MANIFEST} has no exports for ${diagram.slug}. Run \`npm run docs:diagrams\`.`);
        continue;
      }
      const htmlPath = `${DIAGRAMS_DIR}/${diagram.file}`;
      if (exists(htmlPath) && sha256(htmlPath) !== entry.htmlSha256) {
        fail(
          `${htmlPath} changed since its SVG exports were generated. Run \`npm run docs:diagrams\` ` +
            'to regenerate docs/diagrams/export/ and the README blocks.',
        );
      }
      for (const theme of ['light', 'dark'] as const) {
        const file = entry.exports[theme];
        const path = `${EXPORT_DIR}/${file.file}`;
        if (!exists(path)) {
          fail(`${path} is missing. Run \`npm run docs:diagrams\`.`);
        } else if (sha256(path) !== file.sha256) {
          fail(`${path} was edited or is stale. Never hand-edit an export: run \`npm run docs:diagrams\`.`);
        }
      }
    }
    for (const slug of Object.keys(exported.diagrams)) {
      if (!slugs.has(slug)) {
        warn(`${EXPORT_MANIFEST} still lists ${slug}, which ${METADATA} no longer describes.`);
      }
    }
  }

  // 3. Both READMEs exist and carry exactly the generated blocks.
  for (const locale of ['en', 'es'] as const) {
    const path = README[locale];
    if (!exists(path)) {
      fail(`${path} is missing; both READMEs are required (language switch).`);
      continue;
    }
    const text = read(path);
    const language = blockOf(text, LANGUAGE_BLOCK);
    if (language === null) {
      fail(`${path} has no ${LANGUAGE_BLOCK.start} … ${LANGUAGE_BLOCK.end} language-switch block.`);
    } else if (language !== languageSwitcher(locale)) {
      fail(`${path}: the language switch was edited by hand. Run \`npm run docs:readme\`.`);
    }
    const diagrams = blockOf(text, DIAGRAMS_BLOCK);
    if (diagrams === null) {
      fail(`${path} has no ${DIAGRAMS_BLOCK.start} … ${DIAGRAMS_BLOCK.end} diagrams block.`);
    } else if (diagrams !== diagramSection(locale, data).trim()) {
      fail(`${path}: the architecture-diagram navigation is stale. Run \`npm run docs:readme\`.`);
    }
  }

  // 4. The Spanish README mirrors the English one: same relative links and images. The two README
  // files themselves are excluded because the language switch links them asymmetrically.
  if (exists(README.en) && exists(README.es)) {
    const ignore = new Set<string>([README.en, README.es]);
    const english = new Set([...relativeTargets(read(README.en))].filter((target) => !ignore.has(target)));
    const spanish = new Set([...relativeTargets(read(README.es))].filter((target) => !ignore.has(target)));
    for (const target of english) {
      if (!spanish.has(target)) fail(`${README.es} does not link to ${target}, but ${README.en} does.`);
    }
    for (const target of spanish) {
      if (!english.has(target)) fail(`${README.en} does not link to ${target}, but ${README.es} does.`);
    }
  }

  return { errors, warnings };
}

export function writeReadmeBlocks(): Check {
  const check = verifyReadmeBlocksMetadataOnly();
  if (check.errors.length > 0) return check;
  const data = metadata();
  const { errors, warnings } = { errors: [] as string[], warnings: [] as string[] };
  for (const locale of ['en', 'es'] as const) {
    const path = README[locale];
    if (!exists(path)) {
      errors.push(`${path} is missing; both READMEs are required (language switch).`);
      continue;
    }
    let text = read(path);
    const language = replaceBlock(text, LANGUAGE_BLOCK, languageSwitcher(locale));
    if (language === null) {
      errors.push(`${path} has no ${LANGUAGE_BLOCK.start} … ${LANGUAGE_BLOCK.end} block.`);
      continue;
    }
    text = language;
    const diagrams = replaceBlock(text, DIAGRAMS_BLOCK, diagramSection(locale, data));
    if (diagrams === null) {
      errors.push(`${path} has no ${DIAGRAMS_BLOCK.start} … ${DIAGRAMS_BLOCK.end} block.`);
      continue;
    }
    text = diagrams;
    if (text !== read(path)) writeFileSync(join(root, path), text);
  }
  return { errors, warnings };
}

/** The subset of the checks that does not depend on generated files (safe in --write). */
function verifyReadmeBlocksMetadataOnly(): Check {
  const { errors, warnings } = { errors: [] as string[], warnings: [] as string[] };
  if (!exists(METADATA)) {
    errors.push(`${METADATA} is missing.`);
    return { errors, warnings };
  }
  const data = metadata();
  for (const file of htmlFiles()) {
    if (!data.diagrams.some((diagram) => diagram.file === file)) {
      errors.push(`${DIAGRAMS_DIR}/${file} has no entry in ${METADATA}.`);
    }
  }
  for (const diagram of data.diagrams) {
    if (!exists(`${DIAGRAMS_DIR}/${diagram.file}`)) {
      errors.push(`${METADATA} lists ${diagram.file}, which does not exist.`);
    }
    if (!TYPES.includes(diagram.type)) {
      errors.push(`${METADATA}: ${diagram.slug} has unknown type "${String(diagram.type)}".`);
    }
  }
  return { errors, warnings };
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const write = process.argv.includes('--write');
  const result = write ? writeReadmeBlocks() : verifyReadmeBlocks();
  for (const warning of result.warnings) console.warn(`warning: ${warning}`);
  if (result.errors.length > 0) {
    console.error('README generated blocks are out of date:');
    for (const error of result.errors) console.error(`  - ${error}`);
    process.exit(1);
  }
  console.log(
    write ? 'Rewrote the README language switch and diagram navigation.' : 'README blocks are current.',
  );
}
