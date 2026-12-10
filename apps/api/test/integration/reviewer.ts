import { Merchant, merchantId, storeId } from '@al-tiro/domain';
import { authorization, client, type TestServer } from './support.js';

const PASSWORD = 'contrasena-segura';

/** A unique, valid email per account: every test server starts with an empty account table. */
let emailSequence = 0;
const nextEmail = (): string => {
  emailSequence += 1;
  return `revisor-${emailSequence}@example.com`;
};

export interface ReviewerAccount {
  /** The account bearer token from sign-up: the same session the staff endpoints accept. */
  readonly token: string;
  readonly merchantId: string;
}

/**
 * Creates a reviewer the way an operator does (ADR-0020): a normal account through the real
 * sign-up endpoint, then its `role: 'reviewer'` and `storeId` saved through the aggregate and the
 * repository — self sign-up deliberately refuses privileged roles. The account keeps the session
 * it signed up with, and that bearer token (or the matching HttpOnly cookie in a browser) is the
 * only credential the `/v1/staff/*` endpoints accept: there is no staff token or PIN anywhere.
 */
export async function signUpReviewer(server: TestServer, at = 'store-demo'): Promise<ReviewerAccount> {
  const http = client(server.baseUrl);
  const response = await http.post('/v1/merchant/accounts', {
    name: 'Revisor de prueba',
    email: nextEmail(),
    password: PASSWORD,
  });
  if (response.status !== 200) {
    throw new Error(`reviewer sign-up failed (${response.status}): ${JSON.stringify(response.body)}`);
  }
  const session = response.body as { token: string; merchant: { id: string } };
  const stored = await server.repositories.merchants.findById(merchantId(session.merchant.id));
  if (stored === null) throw new Error(`account ${session.merchant.id} was not persisted`);
  const employerId = merchantId('merchant-staff-employer');
  const updated = Merchant.register({
    id: stored.id,
    name: stored.name,
    email: stored.email,
    password: stored.password,
    role: 'reviewer',
    employerId,
    now: stored.createdAt,
  });
  if (!updated.ok) throw new Error(`could not provision the reviewer: ${updated.error}`);
  await server.repositories.merchants.save(updated.value);
  // #336: the reviewer's stores are assignments, not a field on the account.
  await server.repositories.reviewerAssignments.replace(
    updated.value.id,
    [storeId(at)],
    employerId,
    stored.createdAt,
  );
  return { token: session.token, merchantId: session.merchant.id };
}

/** The bearer headers a reviewer session sends to `/v1/staff/*`. */
export const reviewerHeaders = (reviewer: ReviewerAccount): Record<string, string> =>
  authorization(reviewer.token);
