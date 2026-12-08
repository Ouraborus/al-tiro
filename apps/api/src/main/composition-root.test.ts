import { describe, expect, it } from 'vitest';
import { MemoryLogger } from '../adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../adapters/persistence/in-memory/in-memory-repositories.js';
import { composeApp } from './composition-root.js';
import { loadConfig } from './config.js';

const MASTER_KEY = Buffer.alloc(32, 7).toString('base64');

/** A complete environment for a deployment with the real pey adapter. */
const baseEnv = {
  RECEIPT_HMAC_SECRET: 'x'.repeat(40),
  STAFF_TOKENS: 'store-demo:demo-staff-token',
  PEY_API_KEY: 'key',
  PEY_WEBHOOK_SECRET: 'whsec_x',
} as const;

const sandboxEnv = { ...baseEnv, ADAPTERS: 'sandbox' };
const productionEnv = { ...baseEnv, ADAPTERS: 'production', SECRETS_MASTER_KEY: MASTER_KEY };

describe('composeApp merchant secrets (#177)', () => {
  it('refuses to compose a production app without a master key', () => {
    // Belt and braces for the config guard: no hand-built AppConfig may boot production on an
    // in-memory secret store, because the store record would outlive its credentials.
    const sandbox = loadConfig(sandboxEnv);
    expect(() =>
      composeApp({ ...sandbox, adapters: 'production' }, { repositories: inMemoryRepositories() }),
    ).toThrow(/SECRETS_MASTER_KEY is required when ADAPTERS=production/);
  });

  it('keeps the boot warning and the in-memory store in sandbox mode', () => {
    const logger = new MemoryLogger();
    const composed = composeApp(loadConfig(sandboxEnv), {
      logger,
      repositories: inMemoryRepositories(),
    });

    expect(composed.secrets.durable).toBe(false);
    expect(
      logger.entries.some(
        (entry) => entry.level === 'warn' && entry.message.includes('SECRETS_MASTER_KEY is not set'),
      ),
    ).toBe(true);
    composed.close();
  });

  it('wires the encrypted, durable store in production', () => {
    const composed = composeApp(loadConfig(productionEnv), {
      logger: new MemoryLogger(),
      repositories: inMemoryRepositories(),
    });

    expect(composed.secrets.durable).toBe(true);
    composed.close();
  });
});

describe('composeApp scheduled-job wiring (#221)', () => {
  it('exposes the pinned process instance id and an empty job-run registry', () => {
    const composed = composeApp(loadConfig({}), {
      logger: new MemoryLogger(),
      repositories: inMemoryRepositories(),
      instanceId: 'api-test-1',
    });

    // `/health` and the leases use the same id, so a run can be traced back to this process.
    expect(composed.instanceId).toBe('api-test-1');
    expect(composed.jobRuns.snapshot()).toEqual([]);
    composed.close();
  });

  it('generates a fresh instance id per composition when the test does not pin one', () => {
    const first = composeApp(loadConfig({}), {
      logger: new MemoryLogger(),
      repositories: inMemoryRepositories(),
    });
    const second = composeApp(loadConfig({}), {
      logger: new MemoryLogger(),
      repositories: inMemoryRepositories(),
    });

    expect(first.instanceId).toMatch(/^api-[0-9a-f-]{36}$/);
    expect(second.instanceId).not.toBe(first.instanceId);
    first.close();
    second.close();
  });
});
