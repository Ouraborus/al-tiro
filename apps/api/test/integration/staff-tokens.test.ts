import { Receipt, StaffToken, receiptId, staffTokenId, storeId } from '@al-tiro/domain';
import { DEMO_STORE, aPaidCheckout } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { HashedStaffTokens } from '../../src/adapters/auth/hashed-staff-tokens.js';
import type { InMemoryAuditCheckRepository } from '../../src/adapters/persistence/in-memory/in-memory-audit-check-repository.js';
import { authorization, client, errorCode, startTestServer, type TestServer } from './support.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');

interface Issued {
  readonly id: ReturnType<typeof staffTokenId>;
  readonly credential: string;
}

/** Issues a repository-backed staff token for the seeded demo store. */
const issueStaffToken = async (server: TestServer, label = 'Katia mostrador'): Promise<Issued> => {
  const secrets = new HashedStaffTokens();
  const issued = await secrets.issue();
  const token = StaffToken.issue({
    id: staffTokenId(`staff-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
    storeId: DEMO_STORE,
    label,
    tokenHash: issued.tokenHash,
    now: NOW,
  });
  if (!token.ok) throw new Error(token.error);
  await server.repositories.staffTokens.save(token.value);
  return { id: token.value.id, credential: issued.token };
};

describe('staff tokens over HTTP (#191)', () => {
  it(
    'accepts an issued token, revoking it stops access immediately, and lastUsedAt is recorded',
    { timeout: 20_000 },
    async () => {
      const server = await startTestServer();
      try {
        const http = client(server.baseUrl);
        const { id, credential } = await issueStaffToken(server);

        const before = await http.get('/v1/staff/checks', authorization(credential));
        expect(before.status).toBe(200);
        expect((await server.repositories.staffTokens.findById(id))?.lastUsedAt).toEqual(NOW);

        const token = await server.repositories.staffTokens.findById(id);
        if (!token) throw new Error('setup');
        await server.repositories.staffTokens.save(token.revoke(NOW));

        const after = await http.get('/v1/staff/checks', authorization(credential));
        expect([after.status, errorCode(after.body)]).toEqual([401, 'unauthorized']);

        // Unknown and revoked are indistinguishable to the caller.
        const unknown = await http.get('/v1/staff/checks', authorization('nunca-existio'));
        expect([unknown.status, errorCode(unknown.body)]).toEqual([401, 'unauthorized']);
      } finally {
        await server.stop();
      }
    },
  );

  it('records which staff token performed the exit check', { timeout: 20_000 }, async () => {
    const server = await startTestServer();
    try {
      const http = client(server.baseUrl);
      const { id, credential } = await issueStaffToken(server, 'Guardia turno tarde');
      const checkout = aPaidCheckout();
      const issued = Receipt.issue({ id: receiptId('re-staff-audit'), checkout, now: NOW });
      if (!issued.ok) throw new Error(issued.error);
      await server.repositories.checkouts.save(checkout);
      await server.repositories.receipts.save(issued.value.receipt);

      const response = await http.post(
        '/v1/staff/checks',
        { receiptId: issued.value.receipt.id, outcome: 'matched' },
        authorization(credential),
      );
      expect(response.status).toBe(200);

      const checks = server.repositories.auditChecks as InMemoryAuditCheckRepository;
      expect(checks.all()).toMatchObject([{ storeId: DEMO_STORE, staffTokenId: id, outcome: 'matched' }]);
      // The credential itself never reaches the audit row.
      expect(JSON.stringify(checks.all())).not.toContain(credential);
    } finally {
      await server.stop();
    }
  });

  it('keeps the environment bootstrap token working for the demo', { timeout: 20_000 }, async () => {
    const server = await startTestServer();
    try {
      const http = client(server.baseUrl);
      const response = await http.get('/v1/staff/checks', authorization('demo-staff-token'));
      expect(response.status).toBe(200);
      // An environment-only credential has no per-token identity (deprecated bootstrap path).
      expect(await server.repositories.staffTokens.listByStore(storeId('store-demo'))).toEqual([]);
    } finally {
      await server.stop();
    }
  });
});
