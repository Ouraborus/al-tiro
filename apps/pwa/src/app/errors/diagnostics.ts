import type { AppError } from './app-error';

/** The i18n lines of the copied diagnosis (`errorSystem.diagnostics` in `es-MX.ts`). */
export interface DiagnosticsLabels {
  readonly header: string;
  readonly reference: (reference: string) => string;
  readonly when: (instant: string) => string;
  readonly screen: (path: string) => string;
  readonly error: (code: string, kind: string) => string;
  readonly request: (id: string) => string;
  readonly status: (status: number) => string;
  readonly connectivity: (online: boolean) => string;
  readonly browser: (agent: string) => string;
}

export interface DiagnosticsInput {
  readonly reference: string;
  readonly at: Date;
  readonly route: string;
  readonly error: AppError;
  readonly online: boolean;
  readonly userAgent?: string;
  readonly labels: DiagnosticsLabels;
}

const MAX_SCREEN_PATH = 120;
const MAX_USER_AGENT = 240;

/**
 * The screen, reduced to a path: query string and fragment are dropped, so a report never
 * carries the values a screen put in the URL, and anything that is not a plain path character
 * goes too.
 */
export function screenPath(route: string): string {
  let path: string;
  try {
    path = new URL(route, 'https://altiro.local').pathname;
  } catch {
    path = '/';
  }
  const clean = path.replace(/[^A-Za-z0-9/._~-]/g, '').slice(0, MAX_SCREEN_PATH);
  return clean.startsWith('/') && clean.length > 0 ? clean : '/';
}

/**
 * What "Copiar detalles" puts on the clipboard. It carries only what is needed to find the
 * failure and no personal data: no session id, no phone number, no token, no cart contents, and
 * not the developer-only `detail`. The user hands it to staff or support, who quote the
 * reference.
 */
export function diagnosticsFor({
  reference,
  at,
  route,
  error,
  online,
  userAgent,
  labels,
}: DiagnosticsInput): string {
  const lines = [
    labels.header,
    labels.reference(reference),
    labels.when(at.toISOString()),
    labels.screen(screenPath(route)),
    labels.error(error.code, error.kind),
  ];
  if (error.status > 0) lines.push(labels.status(error.status));
  // The id the API gave the request: support finds its log line with it (#171).
  if (error.requestId !== null) lines.push(labels.request(error.requestId));
  lines.push(labels.connectivity(online));
  // A header value cannot contain line breaks; a forged one must not break the copied block.
  const agent = (userAgent ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (agent.length > 0) lines.push(labels.browser(agent.slice(0, MAX_USER_AGENT)));
  return lines.join('\n');
}
