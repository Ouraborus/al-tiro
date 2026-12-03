import { InvoicingSetupDto } from '@al-tiro/contracts';
import { storeId as storeIdOf } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';
import { FakeInvoicingGateway } from '../../src/adapters/invoicing/fake-invoicing-gateway.js';
import {
  authorization,
  client,
  errorCode,
  signUpMerchant,
  startTestServer,
  type SignedUpMerchant,
  type TestServer,
} from './support.js';

const ISSUER = { rfc: 'EKU9003173C9', name: 'ESCUELA KEMPER URGATE', regime: '601', postalCode: '42501' };
const YEAR_MS = 365 * 24 * 60 * 60 * 1_000;
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

describe('merchant invoicing setup over HTTP', () => {
  const withServer = async (
    env: NodeJS.ProcessEnv,
    run: (http: ReturnType<typeof client>, server: TestServer) => Promise<void>,
  ): Promise<void> => {
    const server = await startTestServer(env);
    try {
      await run(client(server.baseUrl), server);
    } finally {
      await server.stop();
    }
  };

  const createStore = async (http: ReturnType<typeof client>, merchant: SignedUpMerchant) => {
    const response = await http.post(
      '/v1/stores',
      { name: 'Abarrotes de Katia' },
      authorization(merchant.token),
    );
    if (response.status !== 200) throw new Error(`store creation failed: ${JSON.stringify(response.body)}`);
    return (response.body as { id: string }).id;
  };

  const csd = (server: TestServer, rfc = ISSUER.rfc) => {
    const now = server.clock.now().getTime();
    const files = FakeInvoicingGateway.csd(rfc, new Date(now - YEAR_MS), new Date(now + 2 * YEAR_MS));
    return {
      certificate: b64(files.certificate),
      privateKey: b64(files.privateKey),
      password: files.password,
    };
  };

  it('walks a store from not configured to active, keeping no key material', async () => {
    await withServer({ INVOICING_PROVIDER: 'fake' }, async (http, server) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);
      const path = `/v1/merchant/stores/${storeId}/invoicing`;

      const initial = await http.get(path, authorization(merchant.token));
      expect(initial.status).toBe(200);
      expect(InvoicingSetupDto.parse(initial.body)).toMatchObject({
        available: true,
        state: 'not-configured',
      });

      const configured = await http.patch(
        path,
        { ...ISSUER, rfc: ' eku9003173c9 ', mode: 'al-tiro' },
        authorization(merchant.token),
      );
      expect(configured.status).toBe(200);
      expect(InvoicingSetupDto.parse(configured.body)).toMatchObject({
        state: 'needs-certificate',
        mode: 'al-tiro',
        issuer: ISSUER,
        certificate: null,
      });

      const registered = await http.post(`${path}/certificate`, csd(server), authorization(merchant.token));
      expect(registered.status).toBe(200);
      const dto = InvoicingSetupDto.parse(registered.body);
      expect(dto.state).toBe('active');
      expect(dto.certificate?.number).toMatch(/^\d{20}$/);

      // Nothing secret travels back or lands in the logs.
      expect(JSON.stringify(registered.body)).not.toContain('fake-csd-password');
      expect(JSON.stringify(server.logger.entries)).not.toContain('fake-csd-password');
      // Only certificate metadata is kept: exact keys, so new fields cannot slip key material in.
      const stored = (await server.repositories.stores.findById(storeIdOf(dto.storeId)))?.toSnapshot();
      expect(Object.keys(stored?.invoicing ?? {}).sort()).toEqual([
        'certificate',
        'issuer',
        'mode',
        'updatedAt',
      ]);
      expect(Object.keys(stored?.invoicing?.certificate ?? {}).sort()).toEqual([
        'number',
        'rfc',
        'validFrom',
        'validUntil',
      ]);
      const files = csd(server);
      const serialized = JSON.stringify(stored);
      for (const secret of [files.password, files.privateKey, 'FAKE-KEY'])
        expect(serialized).not.toContain(secret);
    });
  });

  it('sets the store time zone, keeps it when omitted, and rejects unknown zones (#146)', async () => {
    await withServer({ INVOICING_PROVIDER: 'fake' }, async (http) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);
      const path = `/v1/merchant/stores/${storeId}/invoicing`;

      const initial = InvoicingSetupDto.parse((await http.get(path, authorization(merchant.token))).body);
      expect(initial.timeZone).toBe('America/Mexico_City');

      const cancun = await http.patch(
        path,
        { ...ISSUER, mode: 'al-tiro', timeZone: 'America/Cancun' },
        authorization(merchant.token),
      );
      expect(InvoicingSetupDto.parse(cancun.body).timeZone).toBe('America/Cancun');
      const kept = await http.patch(path, { ...ISSUER, mode: 'al-tiro' }, authorization(merchant.token));
      expect(InvoicingSetupDto.parse(kept.body).timeZone).toBe('America/Cancun');

      for (const timeZone of ['America/Monterrey', 'Europe/Madrid', 'UTC-5']) {
        const bad = await http.patch(
          path,
          { ...ISSUER, mode: 'al-tiro', timeZone },
          authorization(merchant.token),
        );
        expect([bad.status, errorCode(bad.body)]).toEqual([400, 'validation-failed']);
      }
    });
  });

  it('maps CSD problems to specific codes', async () => {
    await withServer({ INVOICING_PROVIDER: 'fake' }, async (http, server) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);
      const path = `/v1/merchant/stores/${storeId}/invoicing`;

      const early = await http.post(`${path}/certificate`, csd(server), authorization(merchant.token));
      expect([early.status, errorCode(early.body)]).toEqual([409, 'invoicing-not-configured']);

      await http.patch(path, { ...ISSUER, mode: 'al-tiro' }, authorization(merchant.token));
      const wrongPassword = await http.post(
        `${path}/certificate`,
        { ...csd(server), password: 'nope' },
        authorization(merchant.token),
      );
      expect([wrongPassword.status, errorCode(wrongPassword.body)]).toEqual([422, 'certificate-invalid']);
      const otherRfc = await http.post(
        `${path}/certificate`,
        csd(server, 'GODE561231GR8'),
        authorization(merchant.token),
      );
      expect([otherRfc.status, errorCode(otherRfc.body)]).toEqual([422, 'certificate-rfc-mismatch']);

      await http.patch(path, { ...ISSUER, mode: 'external' }, authorization(merchant.token));
      const external = await http.post(`${path}/certificate`, csd(server), authorization(merchant.token));
      expect(errorCode(external.body)).toBe('invoicing-not-configured');
    });
  });

  it('rejects invalid profiles and hides other merchants stores', async () => {
    await withServer({ INVOICING_PROVIDER: 'fake' }, async (http, server) => {
      const owner = await signUpMerchant(http);
      const intruder = await signUpMerchant(http, { email: 'otro@example.com' });
      const storeId = await createStore(http, owner);
      const path = `/v1/merchant/stores/${storeId}/invoicing`;

      const generic = await http.patch(
        path,
        { ...ISSUER, rfc: 'XAXX010101000', mode: 'al-tiro' },
        authorization(owner.token),
      );
      expect([generic.status, errorCode(generic.body)]).toEqual([400, 'validation-failed']);

      const foreign = await http.get(path, authorization(intruder.token));
      expect([foreign.status, errorCode(foreign.body)]).toEqual([404, 'store-not-found']);
      const foreignPatch = await http.patch(
        path,
        { ...ISSUER, mode: 'al-tiro' },
        authorization(intruder.token),
      );
      expect(errorCode(foreignPatch.body)).toBe('store-not-found');
      await http.patch(path, { ...ISSUER, mode: 'al-tiro' }, authorization(owner.token));
      const foreignCertificate = await http.post(
        `${path}/certificate`,
        csd(server),
        authorization(intruder.token),
      );
      expect([foreignCertificate.status, errorCode(foreignCertificate.body)]).toEqual([
        404,
        'store-not-found',
      ]);
    });
  });

  it('says invoicing is unavailable when no PAC is configured, but still saves the profile', async () => {
    await withServer({}, async (http, server) => {
      const merchant = await signUpMerchant(http);
      const storeId = await createStore(http, merchant);
      const path = `/v1/merchant/stores/${storeId}/invoicing`;
      const configured = await http.patch(
        path,
        { ...ISSUER, mode: 'al-tiro' },
        authorization(merchant.token),
      );
      expect(InvoicingSetupDto.parse(configured.body)).toMatchObject({
        available: false,
        state: 'needs-certificate',
      });
      const registered = await http.post(`${path}/certificate`, csd(server), authorization(merchant.token));
      expect([registered.status, errorCode(registered.body)]).toEqual([503, 'invoicing-unavailable']);
    });
  });
});
