import type { StoreProfileDto } from '@al-tiro/contracts';
import { failure, success, type ApiErrorCode, type ApiResult } from './shopper-api';
import type { CreateStoreInput, MerchantApi } from './merchant-api';

/** `Abarrotes La Esquina` → `abarrotes-la-esquina` (same rule the API uses). */
export const entryCodeFor = (name: string): string => {
  const slug = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/g, '');
  return slug.length >= 2 ? slug : 'tienda';
};

export interface InMemoryMerchantApiOptions {
  /** When set, every call fails with this code (tests for the error states). */
  readonly fail?: ApiErrorCode;
  readonly copiedProducts?: number;
}

/** Adapter: a scripted onboarding API for tests and demos. */
export class InMemoryMerchantApi implements MerchantApi {
  readonly requests: CreateStoreInput[] = [];

  constructor(private readonly options: InMemoryMerchantApiOptions = {}) {}

  async createStore(input: CreateStoreInput): Promise<ApiResult<StoreProfileDto>> {
    this.requests.push(input);
    if (this.options.fail) return failure(this.options.fail, 400);

    const entryCode = entryCodeFor(input.name);
    return success(
      {
        id: `store-${this.requests.length}`,
        name: input.name.trim(),
        branch: input.branch ?? null,
        entryCode,
        paymentMode: 'demo',
        entryPath: `/s/${entryCode}`,
        copiedProducts: this.options.copiedProducts ?? 3,
      },
      200,
    );
  }
}
