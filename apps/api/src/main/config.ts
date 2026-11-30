/** Which adapter family the composition root wires. See docs/ARCHITECTURE.md. */
export const ADAPTER_MODES = ['fake', 'sandbox', 'production'] as const;
export type AdapterMode = (typeof ADAPTER_MODES)[number];

export interface AppConfig {
  readonly port: number;
  readonly adapters: AdapterMode;
}

/** Reads and validates configuration from environment variables. Fails fast on invalid values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const port = Number(env['PORT'] ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`Invalid PORT: "${env['PORT']}"`);
  }

  const adapters = (env['ADAPTERS'] ?? 'fake') as AdapterMode;
  if (!ADAPTER_MODES.includes(adapters)) {
    throw new Error(`Invalid ADAPTERS: "${env['ADAPTERS']}". Expected one of: ${ADAPTER_MODES.join(', ')}`);
  }

  return { port, adapters };
}
