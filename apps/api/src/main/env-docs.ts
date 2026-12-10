import { ENV_VARIABLES, type EnvVariableDoc } from './config.js';

/** The generated block markers in docs/OPERATIONS.md. */
export const ENV_DOCS_START = '<!-- env-docs:start -->';
export const ENV_DOCS_END = '<!-- env-docs:end -->';

const GENERATED_HEADER =
  '# Generated from apps/api/src/main/config.ts by `npm run env:docs` (#193).\n' +
  '# Do not edit by hand: change the config schema and regenerate.\n' +
  '# Copy to .env and fill in. Never commit the real .env.';

/** Groups variables in the order they first appear in ENV_VARIABLES. */
function grouped(variables: readonly EnvVariableDoc[]): [string, EnvVariableDoc[]][] {
  const groups = new Map<string, EnvVariableDoc[]>();
  for (const variable of variables) {
    const list = groups.get(variable.group) ?? [];
    list.push(variable);
    groups.set(variable.group, list);
  }
  return [...groups.entries()];
}

/** `.env.example`, fully generated from the schema documentation. */
export function renderEnvExample(): string {
  const lines = [GENERATED_HEADER, ''];
  for (const [group, variables] of grouped(ENV_VARIABLES)) {
    lines.push(`# --- ${group} ---`);
    for (const variable of variables) {
      lines.push(`# ${variable.description}`);
      if (variable.required) lines.push(`# Required: ${variable.required}`);
      // A commented variable is one whose unset value is meaningful and whose empty form fails
      // the boot (`LIVE_PAYMENT_STORES`): copying this file must not stop the API from starting.
      lines.push(`${variable.commented === true ? '# ' : ''}${variable.name}=${variable.example}`);
      lines.push('');
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** The environment table in `docs/OPERATIONS.md`, between the generated block markers. */
export function renderOperationsTable(): string {
  const rows = ENV_VARIABLES.filter((variable) => variable.consumer !== 'pwa').map((variable) => {
    const required = variable.required ? `Yes (${variable.required})` : 'No';
    const defaultValue = variable.example ? `\`${variable.example}\`` : '—';
    const secret = variable.secret ? ' Secret: never commit or log it.' : '';
    return `| \`${variable.name}\` | ${required} | ${defaultValue} | ${variable.description}${secret} |`;
  });
  return [
    ENV_DOCS_START,
    '| Variable | Required | Default | Purpose |',
    '|---|---|---|---|',
    ...rows,
    ENV_DOCS_END,
  ].join('\n');
}

/**
 * Replaces the generated block in a markdown file, keeping the prose around it. Returns `null`
 * when the file has no markers (the caller cannot know where to put the table).
 */
export function replaceEnvDocsBlock(source: string, block: string): string | null {
  const start = source.indexOf(ENV_DOCS_START);
  const end = source.indexOf(ENV_DOCS_END);
  if (start < 0 || end < start) return null;
  return `${source.slice(0, start)}${block}${source.slice(end + ENV_DOCS_END.length)}`;
}
