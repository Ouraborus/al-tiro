import {
  BuyerPurchaseDetailDto,
  BuyerPurchasesDto,
  CartDto,
  CheckoutDto,
  CheckoutEventDto,
  ENDPOINTS,
  ErrorDto,
  LandingVideosResponse,
  MERCHANT_CSRF_HEADER,
  MERCHANT_CSRF_HEADER_VALUE,
  ReceiptDto,
  ReceiptQrDto,
  SessionDto,
  StoreDirectoryResponse,
  type Endpoint,
  type PaymentChannelDto,
} from '@al-tiro/contracts';
import type * as z from 'zod/mini';
import { fillPath } from './fill-path';
import { failure, isSettled, responseMeta, success, type ApiResult, type ShopperApi } from './shopper-api';

/** Catch-up interval when live updates are not available (no EventSource, dropped stream). */
const POLL_MS = 3_000;

export interface HttpShopperApiOptions {
  /** Origin of the API, e.g. `https://api.altiro.mx`. Empty string: same origin as the PWA. */
  readonly baseUrl: string;
  readonly fetch?: typeof fetch;
  /** Give up after this long and report `network-unavailable`. */
  readonly timeoutMs?: number;
  /** Server-Sent Events implementation; `null` forces polling. Defaults to the browser's. */
  readonly eventSource?: typeof EventSource | null;
}

type Params = Readonly<Record<string, string>>;

/**
 * Adapter: the real API over HTTPS. Paths and schemas come from `ENDPOINTS`, the same registry
 * the server routes are built from, and every response is validated at runtime.
 */
export class HttpShopperApi implements ShopperApi {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: HttpShopperApiOptions) {
    this.fetchFn = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  listStoreDirectory() {
    return this.call(ENDPOINTS.listStoreDirectory, {}, StoreDirectoryResponse);
  }

  listLandingVideos() {
    return this.call(ENDPOINTS.listLandingVideos, {}, LandingVideosResponse);
  }

  startSession(storeCode: string) {
    return this.call(ENDPOINTS.startSession, {}, SessionDto, { storeCode });
  }

  getCart(sessionId: string) {
    return this.call(ENDPOINTS.getCart, { sessionId }, CartDto);
  }

  scanItem(sessionId: string, barcode: string, scanId?: string) {
    return this.call(
      ENDPOINTS.scanItem,
      { sessionId },
      CartDto,
      scanId === undefined ? { barcode } : { barcode, scanId },
    );
  }

  updateQuantity(sessionId: string, lineKey: string, quantity: number) {
    return this.call(ENDPOINTS.updateQuantity, { sessionId, lineKey }, CartDto, { quantity });
  }

  removeItem(sessionId: string, lineKey: string) {
    return this.call(ENDPOINTS.removeItem, { sessionId, lineKey }, CartDto);
  }

  createCheckout(sessionId: string, channel: PaymentChannelDto, simulated?: boolean) {
    return this.call(ENDPOINTS.createCheckout, { sessionId }, CheckoutDto, {
      channel,
      ...(simulated === true ? { simulated: true } : {}),
    });
  }

  getCheckout(sessionId: string) {
    return this.call(ENDPOINTS.getCheckout, { sessionId }, CheckoutDto);
  }

  getReceipt(sessionId: string) {
    return this.call(ENDPOINTS.getReceipt, { sessionId }, ReceiptDto);
  }

  getReceiptQr(sessionId: string) {
    return this.call(ENDPOINTS.getReceiptQr, { sessionId }, ReceiptQrDto);
  }

  listPurchases(before?: string) {
    return this.call(
      ENDPOINTS.listBuyerPurchases,
      {},
      BuyerPurchasesDto,
      undefined,
      before === undefined ? undefined : { before },
    );
  }

  getPurchase(checkoutId: string) {
    return this.call(ENDPOINTS.getBuyerPurchase, { checkoutId }, BuyerPurchaseDetailDto);
  }

  /**
   * Server-Sent Events (`checkout.updated`), validated against the contract. Where there is no
   * `EventSource`, or while the stream is down (the browser reconnects by itself), the state is
   * also read every few seconds, so a confirmation is never missed.
   */
  watchCheckout(sessionId: string, onUpdate: (checkout: CheckoutDto) => void): () => void {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let source: EventSource | null = null;

    const stop = () => {
      stopped = true;
      clearTimeout(timer);
      source?.close();
    };
    const deliver = (checkout: CheckoutDto) => {
      if (stopped) return;
      onUpdate(checkout);
      if (isSettled(checkout)) stop();
    };
    const poll = async () => {
      if (stopped) return;
      const result = await this.getCheckout(sessionId);
      if (result.ok) deliver(result.value);
      if (!stopped) timer = setTimeout(() => void poll(), POLL_MS);
    };

    const Source = this.options.eventSource === undefined ? globalThis.EventSource : this.options.eventSource;
    if (typeof Source !== 'function') {
      void poll();
      return stop;
    }
    source = new Source(`${this.options.baseUrl}${fillPath(ENDPOINTS.checkoutEvents.path, { sessionId })}`);
    source.addEventListener('checkout.updated', (event) => {
      try {
        const parsed = CheckoutEventDto.safeParse(JSON.parse((event as MessageEvent<string>).data));
        if (parsed.success) deliver(parsed.data.checkout);
      } catch {
        // Not JSON: ignore this message, the next one or the catch-up read will do.
      }
    });
    source.addEventListener('open', () => clearTimeout(timer));
    source.addEventListener('error', () => {
      clearTimeout(timer);
      if (!stopped) timer = setTimeout(() => void poll(), POLL_MS);
    });
    return stop;
  }

  private async call<S extends z.ZodMiniType>(
    endpoint: Endpoint,
    params: Params,
    schema: S,
    body?: unknown,
    query?: Readonly<Record<string, string>>,
  ): Promise<ApiResult<z.infer<S>>> {
    // The visitor may hold a buyer account cookie (ADR-0020): `credentials: 'same-origin'` sends
    // it, and a mutation carries the CSRF header a cookie-sourced POST requires (ADR-0011). On a
    // GET the header is harmless; the server only checks it on state-changing methods.
    const init: RequestInit = {
      method: endpoint.method,
      credentials: 'same-origin',
      headers: {
        accept: 'application/json',
        [MERCHANT_CSRF_HEADER]: MERCHANT_CSRF_HEADER_VALUE,
      },
    };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers = { ...init.headers, 'content-type': 'application/json' };
    }
    if (typeof AbortSignal.timeout === 'function') init.signal = AbortSignal.timeout(this.timeoutMs);
    // Changes still reach the server if the shopper reloads or closes the app right after a tap.
    if (endpoint.method !== 'GET') init.keepalive = true;

    const search = query === undefined ? '' : `?${new URLSearchParams(query).toString()}`;
    let response: Response;
    try {
      response = await this.fetchFn(
        `${this.options.baseUrl}${fillPath(endpoint.path, params)}${search}`,
        init,
      );
    } catch {
      return failure('network-unavailable', 0);
    }

    const meta = responseMeta(response);
    const json = await response.json().catch(() => undefined);
    if (response.ok) {
      const parsed = schema.safeParse(json);
      return parsed.success
        ? success(parsed.data as z.infer<S>, response.status)
        : failure('invalid-response', response.status, meta);
    }
    const error = ErrorDto.safeParse(json);
    return failure(error.success ? error.data.error.code : 'invalid-response', response.status, meta);
  }
}
