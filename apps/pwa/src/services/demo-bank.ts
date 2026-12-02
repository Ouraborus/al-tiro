import type { InMemoryShopperApi } from './api/in-memory-shopper-api';
import type { PaymentOutcome } from './api/shopper-api';

/**
 * Port: the shopper's bank when the store collects in `demo` mode. There is no banking app to
 * accept the CoDi request, so the checkout screen offers buttons that answer for it. The checkout
 * screen decides whether to show them from the store's payment mode, never from the deployment.
 */
export interface DemoBank {
  settle(sessionId: string, outcome: PaymentOutcome): Promise<boolean>;
}

/** Adapter: uses the API's development route, which settles only stores in demo mode. */
export class HttpDemoBank implements DemoBank {
  private readonly fetchFn: typeof fetch;

  constructor(
    private readonly baseUrl: string,
    fetchFn?: typeof fetch,
  ) {
    this.fetchFn = fetchFn ?? ((input, init) => globalThis.fetch(input, init));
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
  constructor(private readonly api: InMemoryShopperApi) {}

  async settle(sessionId: string, outcome: PaymentOutcome): Promise<boolean> {
    return this.api.settle(sessionId, outcome);
  }
}
