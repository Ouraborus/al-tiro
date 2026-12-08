import { describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../adapters/persistence/in-memory/in-memory-repositories.js';
import { zeroOperationCounts } from '../../application/ports/operation-counters.js';
import { loadConfig } from '../config.js';
import { wireAuth } from './auth.js';
import { wireInvoicing } from './invoicing.js';
import { wirePersistence } from './persistence.js';
import { wireRuntime } from './runtime.js';

/**
 * The wiring modules are built and tested without `composeApp`: each takes typed inputs and
 * returns a typed object, so one area can be exercised in isolation (#184).
 */
describe('wiring modules', () => {
  it('wires persistence without opening a database when repositories are injected', () => {
    const repositories = inMemoryRepositories();
    const persistence = wirePersistence(loadConfig({}), { repositories });

    expect(persistence.database).toBeNull();
    expect(persistence.repositories).toBe(repositories);
    expect(persistence.directory).toBeDefined();
    // Repeated shutdown signals are normal (#178): closing twice must stay a no-op.
    expect(() => {
      persistence.close();
      persistence.close();
    }).not.toThrow();
  });

  it('wires the runtime from the overrides it is given', () => {
    const logger = new MemoryLogger();
    const runtime = wireRuntime({ logger });

    expect(runtime.logger).toBe(logger);
    expect(runtime.startedAt).toBeInstanceOf(Date);
    expect(runtime.counters.snapshot()).toEqual(zeroOperationCounts());
    runtime.sseClients.closeAll();
  });

  it('gives each runtime a process instance id and an empty job-run registry (#221)', () => {
    const pinned = wireRuntime({ instanceId: 'api-test' });
    expect(pinned.instanceId).toBe('api-test');
    expect(pinned.jobRuns.snapshot()).toEqual([]);
    pinned.sseClients.closeAll();

    // Generated per process, never from the scripted `IdGenerator`; two compositions differ.
    const first = wireRuntime({});
    const second = wireRuntime({});
    expect(first.instanceId).toMatch(/^api-[0-9a-f-]{36}$/);
    expect(second.instanceId).not.toBe(first.instanceId);
    first.sseClients.closeAll();
    second.sseClients.closeAll();
  });

  it('leaves invoicing off by default and wires the simulated PAC when asked', () => {
    const off = wireInvoicing({
      config: loadConfig({}),
      runtime: wireRuntime({}),
      persistence: wirePersistence(loadConfig({}), { repositories: inMemoryRepositories() }),
    });
    expect(off.gateway).toBeNull();
    expect(off.issueGlobalInvoices).toBeNull();

    const config = loadConfig({ INVOICING_PROVIDER: 'fake' });
    const on = wireInvoicing({
      config,
      runtime: wireRuntime({}),
      persistence: wirePersistence(config, { repositories: inMemoryRepositories() }),
    });
    expect(on.gateway).not.toBeNull();
    expect(on.issueGlobalInvoices).not.toBeNull();
  });

  it('wires the scriptable Google verifier only in fake mode', () => {
    const fakeConfig = loadConfig({});
    const fake = wireAuth({
      config: fakeConfig,
      runtime: wireRuntime({}),
      persistence: wirePersistence(fakeConfig, { repositories: inMemoryRepositories() }),
    });
    expect(fake.fakeGoogleIdentityVerifier).not.toBeNull();
    expect(fake.googleIdentityVerifier).toBe(fake.fakeGoogleIdentityVerifier);

    const sandboxConfig = loadConfig({
      ADAPTERS: 'sandbox',
      RECEIPT_HMAC_SECRET: 'x'.repeat(40),
      STAFF_TOKENS: 'store-demo:demo-staff-token',
      PEY_API_KEY: 'key',
      PEY_WEBHOOK_SECRET: 'whsec_x',
    });
    const sandbox = wireAuth({
      config: sandboxConfig,
      runtime: wireRuntime({}),
      persistence: wirePersistence(sandboxConfig, { repositories: inMemoryRepositories() }),
    });
    // No GOOGLE_CLIENT_ID: real mode has nothing to verify with, so the route answers
    // `identity-provider-unavailable` instead of silently accepting a token.
    expect(sandbox.fakeGoogleIdentityVerifier).toBeNull();
    expect(sandbox.googleIdentityVerifier).toBeNull();
  });
});
