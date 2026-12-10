import { EntryCode, Money, Store, err, merchantId, storeId, type Result } from '@al-tiro/domain';
import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeInvoicingGateway } from '../../../src/adapters/invoicing/fake-invoicing-gateway.js';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type {
  InvoicingGateway,
  IssuerRegistration,
  RegisterIssuer,
  RegisterIssuerError,
} from '../../../src/application/ports/invoicing-gateway.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { ConfigureInvoicing } from '../../../src/application/use-cases/merchant/configure-invoicing.js';
import { RegisterInvoicingCertificate } from '../../../src/application/use-cases/merchant/register-invoicing-certificate.js';

const OWNER = merchantId('merchant-katia');
const INTRUDER = merchantId('merchant-other');
const STORE = storeId('store-ejemplo-1');
const ISSUER = { rfc: 'EKU9003173C9', name: 'ESCUELA KEMPER URGATE', regime: '601', postalCode: '42501' };
const YEAR_MS = 365 * 24 * 60 * 60 * 1_000;

/** Records every call and answers with a scripted error, or delegates to the fake PAC. */
class ScriptedGateway implements InvoicingGateway {
  readonly registrations: RegisterIssuer[] = [];
  answer: RegisterIssuerError | null = null;
  /** Runs while the "network call" is in flight, before the gateway answers. */
  during: (() => Promise<void>) | null = null;

  constructor(private readonly inner: FakeInvoicingGateway) {}

  async registerIssuer(input: RegisterIssuer): Promise<Result<IssuerRegistration, RegisterIssuerError>> {
    this.registrations.push(input);
    if (this.during) await this.during();
    if (this.answer) return err(this.answer);
    return this.inner.registerIssuer(input);
  }
  issue: InvoicingGateway['issue'] = (draft) => this.inner.issue(draft);
  cancel: InvoicingGateway['cancel'] = (input) => this.inner.cancel(input);
  status: InvoicingGateway['status'] = (store, uuid) => this.inner.status(store, uuid);
}

describe('merchant invoicing setup use cases', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let gateway: ScriptedGateway;
  let logger: MemoryLogger;
  let configure: ConfigureInvoicing;
  let register: RegisterInvoicingCertificate;

  const csd = (rfc = ISSUER.rfc) => {
    const now = clock.now().getTime();
    return FakeInvoicingGateway.csd(rfc, new Date(now - YEAR_MS), new Date(now + 2 * YEAR_MS));
  };

  const registerInput = (overrides: Partial<{ merchantId: typeof OWNER; rfc: string }> = {}) => {
    const files = csd(overrides.rfc);
    return {
      merchantId: overrides.merchantId ?? OWNER,
      storeId: STORE,
      certificate: files.certificate,
      privateKey: files.privateKey,
      password: files.password,
    };
  };

  const configureAs = (mode: 'al-tiro' | 'external', overrides: Partial<typeof ISSUER> = {}) =>
    configure.execute({ merchantId: OWNER, storeId: STORE, ...ISSUER, ...overrides, mode });

  beforeEach(async () => {
    repos = inMemoryRepositories();
    clock = new FixedClock('2026-12-02T12:00:00.000Z');
    gateway = new ScriptedGateway(new FakeInvoicingGateway({ clock, ids: new SequentialIds() }));
    logger = new MemoryLogger();
    configure = new ConfigureInvoicing({ stores: repos.stores, globalInvoices: repos.globalInvoices, clock });
    register = new RegisterInvoicingCertificate({ stores: repos.stores, invoicing: gateway, clock, logger });

    const code = EntryCode.parse('katia-tienda');
    if (!code.ok) throw new Error('fixture');
    const registered = Store.register({
      id: STORE,
      name: 'Abarrotes de Katia',
      branch: null,
      entryCode: code.value,
      paymentMode: 'demo',
      merchantId: OWNER,
      now: new Date('2026-12-01T10:00:00.000Z'),
    });
    if (!registered.ok) throw new Error('fixture');
    await repos.stores.save(registered.value);
  });

  it('locks the time zone once the store has global invoices (#146)', async () => {
    const zone = (timeZone: 'America/Cancun' | 'America/Tijuana' | 'America/Mexico_City') =>
      configure.execute({ merchantId: OWNER, storeId: STORE, ...ISSUER, mode: 'al-tiro', timeZone });
    expect((await zone('America/Cancun')).ok).toBe(true);

    await repos.globalInvoices.save({
      storeId: STORE,
      periodKey: 'daily:2026-12-01',
      periodicity: 'daily',
      timeZone: 'America/Cancun',
      periodStart: new Date('2026-12-01T05:00:00.000Z'),
      periodEnd: new Date('2026-12-02T05:00:00.000Z'),
      deadline: new Date('2026-12-03T05:00:00.000Z'),
      status: 'stamped',
      reason: null,
      receiptIds: [],
      gross: Money.of(100),
      total: Money.of(100),
      roundingDifference: 0,
      uuid: 'uuid-1',
      stampedAt: new Date('2026-12-02T06:00:00.000Z'),
      attempts: 1,
      lastError: null,
      lastAttemptAt: new Date('2026-12-02T06:00:00.000Z'),
    });

    expect(await zone('America/Tijuana')).toEqual({ ok: false, error: 'time-zone-locked' });
    // Saving the same zone, or omitting it, still works.
    expect((await zone('America/Cancun')).ok).toBe(true);
    expect((await configureAs('al-tiro', { name: 'OTRO NOMBRE' })).ok).toBe(true);
    expect((await repos.stores.findById(STORE))?.invoicing?.timeZone).toBe('America/Cancun');
  });

  it('stores only certificate metadata, never key material', async () => {
    await configureAs('al-tiro');
    const input = registerInput();
    const result = await register.execute(input);
    expect(result.ok).toBe(true);

    const stored = (await repos.stores.findById(STORE))?.toSnapshot().invoicing;
    expect(Object.keys(stored ?? {}).sort()).toEqual(['certificate', 'issuer', 'mode', 'updatedAt']);
    expect(Object.keys(stored?.certificate ?? {}).sort()).toEqual([
      'number',
      'rfc',
      'validFrom',
      'validUntil',
    ]);
    // `JSON.stringify` writes byte arrays as numbers, so look for the base64 and the text forms.
    const serialized = JSON.stringify(stored);
    for (const secret of [
      input.password,
      Buffer.from(input.privateKey).toString('base64'),
      new TextDecoder().decode(input.privateKey),
      'FAKE-KEY',
    ])
      expect(serialized).not.toContain(secret);
    expect(JSON.stringify(logger.entries)).not.toContain(input.password);
  });

  it('never calls the PAC when another system invoices the store or no profile exists', async () => {
    expect(await register.execute(registerInput())).toEqual({ ok: false, error: 'invoicing-not-configured' });
    await configureAs('external');
    expect(await register.execute(registerInput())).toEqual({ ok: false, error: 'invoicing-not-configured' });
    expect(gateway.registrations).toHaveLength(0);
  });

  it('answers store-not-found to another merchant, before touching the PAC', async () => {
    await configureAs('al-tiro');
    expect(await register.execute(registerInput({ merchantId: INTRUDER }))).toEqual({
      ok: false,
      error: 'store-not-found',
    });
    expect(gateway.registrations).toHaveLength(0);
  });

  it('answers invoicing-unavailable when no PAC is configured', async () => {
    await configureAs('al-tiro');
    const offline = new RegisterInvoicingCertificate({ stores: repos.stores, invoicing: null, clock });
    expect(await offline.execute(registerInput())).toEqual({ ok: false, error: 'invoicing-unavailable' });
  });

  it.each([
    ['invalid-issuer', 'invoicing-issuer-rejected'],
    ['csd-invalid', 'certificate-invalid'],
    ['csd-rfc-mismatch', 'certificate-rfc-mismatch'],
    ['csd-expired', 'certificate-expired'],
    ['csd-revoked', 'certificate-revoked'],
    ['provider-unavailable', 'invoicing-unavailable'],
    ['timeout', 'invoicing-unavailable'],
  ] as const)('maps the PAC answer %s to %s and records nothing', async (answer, expected) => {
    await configureAs('al-tiro');
    gateway.answer = answer;
    expect(await register.execute(registerInput())).toEqual({ ok: false, error: expected });
    expect((await repos.stores.findById(STORE))?.invoicing?.certificate).toBeNull();
  });

  it('logs provider outages with the store only', async () => {
    await configureAs('al-tiro');
    gateway.answer = 'timeout';
    const input = registerInput();
    await register.execute(input);
    expect(logger.entries).toHaveLength(1);
    expect(logger.entries[0]?.context).toEqual({ storeId: STORE });
  });

  it('keeps changes saved while the PAC was answering', async () => {
    await configureAs('al-tiro');
    gateway.during = async () => {
      await configureAs('al-tiro', { name: 'ESCUELA KEMPER URGATE SA DE CV' });
    };
    const result = await register.execute(registerInput());
    expect(result.ok).toBe(true);
    const stored = (await repos.stores.findById(STORE))?.invoicing;
    expect(stored?.issuer.name).toBe('ESCUELA KEMPER URGATE SA DE CV');
    expect(stored?.certificate?.rfc).toBe(ISSUER.rfc);
  });

  it('drops the CSD if the profile changed to another RFC or mode meanwhile', async () => {
    await configureAs('al-tiro');
    gateway.during = async () => {
      await configureAs('al-tiro', { rfc: 'GODE561231GR8' });
    };
    expect(await register.execute(registerInput())).toEqual({ ok: false, error: 'certificate-rfc-mismatch' });

    await configureAs('al-tiro');
    gateway.during = async () => {
      await configureAs('external');
    };
    expect(await register.execute(registerInput())).toEqual({ ok: false, error: 'invoicing-not-configured' });
    expect((await repos.stores.findById(STORE))?.invoicing?.certificate).toBeNull();
  });
});
