import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { RawWebhook } from '../../src/application/ports/payment-gateway.js';
import { signStandardWebhook } from '../../src/adapters/payments/pey/standard-webhooks.js';

export interface RecordedCharge {
  readonly id: string;
  readonly channel: 'push' | 'qr';
  readonly amount: number;
  readonly concept: string;
  readonly expiration: number;
  readonly phone: string | null;
  readonly metadata: unknown;
  readonly auth: string | null;
  readonly bankAccountId: string | null;
  readonly transactionId: string;
  paid: boolean;
  datePaid: number | null;
  /** What transaction listings report as the paid amount, when a test overrides it. */
  reported?: { readonly amount: unknown };
}

export interface RecordedCall {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
  readonly auth: string | null;
}

/**
 * A local stand-in for pey's CoDi API, used by the `PeyCodiGateway` tests. It speaks the
 * documented shapes (`/codi/pn`, `/codi/qr`, `/transaction/api-key`,
 * `/transaction/codi/qr/{id}`) and signs webhooks with Standard Webhooks, so the adapter is
 * tested against the protocol and not against a mock of itself.
 */
export class FakePeyServer {
  private readonly charges = new Map<string, RecordedCharge>();
  private readonly keys = new Map<
    string,
    { readonly apiKey: string; readonly apiKeyId: string; readonly webhookSecret: string }
  >();
  private readonly events = { count: 0 };
  private readonly bankAccounts = new Map<string, { readonly apiKey: string; readonly codiStatus: string }>();
  private readonly webhookSecretValue = `whsec_${Buffer.from('al-tiro-test-secret').toString('base64')}`;
  private failure: { status: number; times: number } | null = null;
  private counter = 0;
  private server: Server | null = null;

  readonly calls: RecordedCall[] = [];
  delayMs = 0;

  private constructor(private readonly now: () => Date) {}

  static async start(now: () => Date = () => new Date()): Promise<FakePeyServer> {
    const fake = new FakePeyServer(now);
    fake.server = createServer((req, res) => void fake.handle(req, res));
    await new Promise<void>((resolve) => fake.server?.listen(0, '127.0.0.1', resolve));
    return fake;
  }

  get url(): string {
    const address = this.server?.address();
    if (!address || typeof address === 'string') throw new Error('fake pey server is not listening');
    return `http://127.0.0.1:${address.port}`;
  }

  get webhookSecret(): string {
    return this.webhookSecretValue;
  }

  /**
   * Registers another merchant key (`Bearer <apiKey>`), with its own `apiKeyId` and webhook
   * secret, so tests can run several stores' accounts against one server. Charges remember the
   * key that created them; their webhooks carry that key's id and are signed with its secret.
   * Unregistered keys use the default `key_test` id and secret.
   */
  addKey(key: { readonly apiKey: string; readonly apiKeyId: string; readonly webhookSecret: string }): void {
    this.keys.set(key.apiKey, key);
  }

  private keyOf(auth: string | null): { readonly apiKeyId: string; readonly webhookSecret: string } {
    const token = auth?.replace(/^Bearer /, '') ?? '';
    return this.keys.get(token) ?? { apiKeyId: 'key_test', webhookSecret: this.webhookSecretValue };
  }

  /**
   * Registers a CoDi bank account for `GET /bank-account/{id}`, owned by the given API key.
   * An unknown account, or one asked for with another key, answers 404 like pey.
   */
  setBankAccount(account: {
    readonly apiKey: string;
    readonly id: string;
    readonly codiStatus: 'PENDING' | 'PROCESSING' | 'ACTIVE' | 'ERROR';
  }): void {
    this.bankAccounts.set(account.id, { apiKey: account.apiKey, codiStatus: account.codiStatus });
  }

  /** Makes the next `times` requests fail with `status` (used for retry and error mapping). */
  failNext(status: number, times = 1): void {
    this.failure = { status, times };
  }

  /**
   * Makes transaction listings report `amount` for a paid charge instead of its real amount
   * (`undefined` leaves the field out), to test how the gateway reads what pey says it received.
   */
  reportPaidAmount(id: string, amount: unknown): void {
    const charge = this.charges.get(id);
    if (!charge) throw new Error(`unknown fake pey charge ${id}`);
    charge.reported = { amount };
  }

  /** Marks a charge as paid and returns the webhook pey would deliver. */
  settle(id: string): RawWebhook {
    const charge = this.charges.get(id);
    if (!charge) throw new Error(`unknown fake pey charge ${id}`);
    charge.paid = true;
    charge.datePaid = Math.floor(this.now().getTime() / 1_000);

    const payload: Record<string, unknown> = {
      amount: charge.amount,
      apiKeyId: this.keyOf(charge.auth).apiKeyId,
      concept: charge.concept,
      datePaid: charge.datePaid,
      metadata: { externalMetadata: charge.metadata },
      numRef: '0',
      transactionId: charge.transactionId,
      type: charge.channel === 'push' ? 'codi.pn.payment_received' : 'codi.qr.payment_received',
      ...(charge.channel === 'qr' ? { codiQrId: charge.id } : {}),
      ...(charge.bankAccountId ? { bankAccountId: charge.bankAccountId } : {}),
    };
    return this.signedWebhook(JSON.stringify(payload), this.keyOf(charge.auth).webhookSecret);
  }

  /** A provider-authenticated webhook carrying `body`, with a fresh event id. */
  signedWebhook(body: string, secret: string = this.webhookSecretValue): RawWebhook {
    const id = `wh_${++this.events.count}`;
    const timestamp = Math.floor(this.now().getTime() / 1_000);
    return {
      headers: {
        'webhook-id': id,
        'webhook-timestamp': String(timestamp),
        'webhook-signature': signStandardWebhook({
          secret,
          id,
          timestamp,
          body,
        }),
      },
      body,
    };
  }

  /** Signs with an explicit (usually stale) timestamp, to test replay rejection. */
  signedWebhookAt(body: string, timestamp: number): RawWebhook {
    const id = `wh_${++this.events.count}`;
    return {
      headers: {
        'webhook-id': id,
        'webhook-timestamp': String(timestamp),
        'webhook-signature': signStandardWebhook({
          secret: this.webhookSecretValue,
          id,
          timestamp,
          body,
        }),
      },
      body,
    };
  }

  async close(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve, reject) =>
      this.server?.close((error) => (error ? reject(error) : resolve())),
    );
    this.server = null;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const raw = await readBody(req);
    const body = parseBody(raw);
    this.calls.push({
      method: req.method ?? '',
      path: url.pathname,
      body,
      auth: req.headers.authorization ?? null,
    });

    if (this.delayMs > 0) await pause(this.delayMs);

    if (this.failure && this.failure.times > 0) {
      this.failure.times -= 1;
      return json(res, this.failure.status, {
        error: { message: 'injected failure', type: 'INVALID_REQUEST', requestId: 'req_injected' },
      });
    }

    const auth = req.headers.authorization ?? null;
    // Once merchant keys are registered, an unknown key is refused like pey would.
    if (
      this.keys.size > 0 &&
      auth !== 'Bearer key_test' &&
      !this.keys.has(auth?.replace(/^Bearer /, '') ?? '')
    ) {
      return json(res, 401, {
        error: { message: 'invalid api key', type: 'UNAUTHORIZED', requestId: 'req_401' },
      });
    }
    if (req.method === 'POST' && url.pathname === '/codi/pn') {
      return this.createCharge(res, 'push', body, auth);
    }
    if (req.method === 'POST' && url.pathname === '/codi/qr') {
      return this.createCharge(res, 'qr', body, auth);
    }
    if (req.method === 'GET' && url.pathname === '/transaction/api-key') {
      // Like pey: a key only sees its own transactions, paid ones carry no `payableId`, and the
      // charge metadata comes back nested under `metadata.externalMetadata` (production shape,
      // `docs/evidence/production-test.md`).
      const items = [...this.charges.values()]
        .filter((charge) => charge.paid && charge.auth === auth)
        .map((charge) => ({
          id: charge.transactionId,
          status: 'PAID',
          amount: charge.reported ? charge.reported.amount : charge.amount,
          datePaid: charge.datePaid,
          metadata: { externalMetadata: charge.metadata },
        }));
      return json(res, 200, { items, nextToken: null });
    }
    const bankMatch = /^\/bank-account\/(?<id>[^/]+)$/.exec(url.pathname);
    if (req.method === 'GET' && bankMatch) {
      const id = decodeURIComponent(bankMatch.groups?.['id'] ?? '');
      const account = this.bankAccounts.get(id);
      if (!account || account.apiKey !== (auth?.replace(/^Bearer /, '') ?? '')) {
        return json(res, 404, {
          error: { message: 'not found', type: 'NOT_FOUND', requestId: 'req_404' },
        });
      }
      return json(res, 200, {
        id,
        alias: 'Cuenta CoDi de prueba',
        codiStatus: account.codiStatus,
        entity: 'PERSON',
      });
    }

    const qrMatch = /^\/transaction\/codi\/qr\/(?<id>[^/]+)$/.exec(url.pathname);
    if (req.method === 'GET' && qrMatch) {
      const id = decodeURIComponent(qrMatch.groups?.['id'] ?? '');
      const charge = this.charges.get(id);
      if (!charge || charge.channel !== 'qr') {
        return json(res, 404, {
          error: { message: 'not found', type: 'NOT_FOUND', requestId: 'req_404' },
        });
      }
      const items = charge.paid
        ? [
            {
              id: charge.transactionId,
              status: 'PAID',
              amount: charge.reported ? charge.reported.amount : charge.amount,
              datePaid: charge.datePaid,
            },
          ]
        : [];
      return json(res, 200, { items, nextToken: null });
    }

    json(res, 404, { error: { message: 'unknown route', type: 'NOT_FOUND', requestId: 'req_404' } });
  }

  private createCharge(
    res: ServerResponse,
    channel: 'push' | 'qr',
    body: unknown,
    auth: string | null,
  ): void {
    const record = isRecord(body) ? body : {};
    this.counter += 1;
    const id = channel === 'push' ? `codi_${this.counter}` : `qr_${this.counter}`;
    const charge: RecordedCharge = {
      id,
      channel,
      amount: Number(record['amount']),
      concept: String(record['concept'] ?? ''),
      expiration: Number(record['expiration']),
      phone: typeof record['phoneNumber'] === 'string' ? record['phoneNumber'] : null,
      metadata: record['metadata'],
      auth,
      bankAccountId: typeof record['bankAccountId'] === 'string' ? record['bankAccountId'] : null,
      transactionId: `tx_${this.counter}`,
      paid: false,
      datePaid: null,
    };
    this.charges.set(id, charge);
    if (channel === 'push') {
      json(res, 200, { transactionId: charge.transactionId, codiId: id });
      return;
    }
    json(res, 201, { id, qrString: `codi-qr:${id}` });
  }
}

const parseBody = (raw: string): unknown => {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readBody = async (req: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
};

const json = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
