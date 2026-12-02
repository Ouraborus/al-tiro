import { afterAll } from 'vitest';
import { FakePaymentAccountVerifier } from '../../src/adapters/payments/fake-payment-account-verifier.js';
import { PeyPaymentAccountVerifier } from '../../src/adapters/payments/pey-payment-account-verifier.js';
import { FakePeyServer } from '../support/fake-pey-server.js';
import { describePaymentAccountVerifierContract } from './payment-account-verifier.contract.js';

const ACCEPTED_KEY = 'key_accepted';
const REJECTED_KEY = 'key_rejected';
const BANK_ACCOUNT = '01JBANKACCOUNT';

describePaymentAccountVerifierContract('FakePaymentAccountVerifier', () => {
  const verifier = new FakePaymentAccountVerifier({ defaultCodiStatus: 'PENDING' });
  verifier.acceptKey(ACCEPTED_KEY);
  verifier.setCodiStatus(BANK_ACCOUNT, 'PENDING');
  return {
    verifier,
    acceptedApiKey: ACCEPTED_KEY,
    rejectedApiKey: REJECTED_KEY,
    bankAccountId: BANK_ACCOUNT,
    setCodiStatus: (status) => verifier.setCodiStatus(BANK_ACCOUNT, status),
    failNextCall: () => verifier.failNext('provider-unavailable'),
  };
});

describePaymentAccountVerifierContract('PeyPaymentAccountVerifier', async () => {
  const server = await FakePeyServer.start();
  server.addKey({ apiKey: ACCEPTED_KEY, apiKeyId: 'key_1', webhookSecret: 'whsec_test' });
  server.setBankAccount({ apiKey: ACCEPTED_KEY, id: BANK_ACCOUNT, codiStatus: 'PENDING' });
  const verifier = new PeyPaymentAccountVerifier({ baseUrl: server.url });
  afterAll(() => server.close());
  return {
    verifier,
    acceptedApiKey: ACCEPTED_KEY,
    rejectedApiKey: REJECTED_KEY,
    bankAccountId: BANK_ACCOUNT,
    setCodiStatus: (status) =>
      server.setBankAccount({ apiKey: ACCEPTED_KEY, id: BANK_ACCOUNT, codiStatus: status }),
    failNextCall: () => server.failNext(503),
  };
});
