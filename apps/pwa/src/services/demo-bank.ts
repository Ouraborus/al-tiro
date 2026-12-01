import type { InMemoryShopperApi } from './api/in-memory-shopper-api';
import type { PaymentOutcome } from './api/shopper-api';

/**
 * Port: the shopper's bank in demo mode. With the simulated payment provider (`ADAPTERS=fake`)
 * there is no banking app to accept the CoDi request, so the checkout screen offers buttons that
 * answer for it. With a real provider `isAvailable()` is false and nothing is shown.
 */
export interface DemoBank {
  isAvailable(): Promise<boolean>;
  settle(sessionId: string, outcome: PaymentOutcome): Promise<boolean>;
}

/** Adapter: asks the API (`/health` → `adapters: "fake"`) and uses its development route. */
export class HttpDemoBank implements DemoBank {
  private available: Promise<boolean> | null = null;
  private readonly fetchFn: typeof fetch;

  constructor(
    private readonly baseUrl: string,
    fetchFn?: typeof fetch,
  ) {
    this.fetchFn = fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  }

  isAvailable(): Promise<boolean> {
    this.available ??= this.fetchFn(`${this.baseUrl}/health`)
      .then(
        async (response) =>
          response.ok && ((await response.json()) as { adapters?: unknown }).adapters === 'fake',
      )
      .catch(() => false);
    return this.available;
  }

  async settle(sessionId: string, outcome: PaymentOutcome): Promise<boolean> {
    try {
      const response = await this.fetchFn(
        `${this.baseUrl}/v1/dev/sessions/${encodeURIComponent(sessionId)}/checkout/settle`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ outcome }),
        },
      );
      return response.ok;
    } catch {
      return false;
    }
  }
}

/** Adapter: settles payments of an `InMemoryShopperApi`. */
export class InMemoryDemoBank implements DemoBank {
  constructor(
    private readonly api: InMemoryShopperApi,
    private readonly available = true,
  ) {}

  async isAvailable(): Promise<boolean> {
    return this.available;
  }

  async settle(sessionId: string, outcome: PaymentOutcome): Promise<boolean> {
    return this.api.settle(sessionId, outcome);
  }
}
