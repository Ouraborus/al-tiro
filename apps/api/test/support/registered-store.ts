import {
  defaultSecretRef,
  merchantId as toMerchantId,
  paymentAccount,
  paymentAccountSecretRefs,
  storeId,
  type CodiStatus,
  type Clock,
  type IdGenerator,
  type MerchantId,
  type PaymentMode,
  type Store,
} from '@al-tiro/domain';
import type { CatalogRepository } from '../../src/application/ports/repositories/catalog-repository.js';
import type { StoreRepository } from '../../src/application/ports/repositories/store-repository.js';
import type { SecretStore } from '../../src/application/ports/secret-store.js';
import { RegisterStore } from '../../src/application/use-cases/merchant/register-store.js';

/** The subset of the HTTP test client these helpers need. */
export interface StoreHttpClient {
  post: (
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) => Promise<{ status: number; body: unknown }>;
}

export interface RegisteredStore {
  readonly id: string;
  readonly entryCode: string;
  readonly name: string;
}

export interface StoreRegistration {
  readonly name?: string;
  /** The code shoppers open as `/s/<entryCode>`. Omitted: derived from the name. */
  readonly entryCode?: string;
}

/**
 * Registers a store the way the PWA does at `/alta`: `POST /v1/stores` with the seller's session.
 * Since #340 the deployment seeds no real store, so suites that need one register it here.
 */
export async function registerStore(
  http: StoreHttpClient,
  merchant: { readonly token: string },
  options: StoreRegistration = {},
): Promise<RegisteredStore> {
  const response = await http.post(
    '/v1/stores',
    {
      name: options.name ?? 'Abarrotes La Esquina',
      ...(options.entryCode ? { entryCode: options.entryCode } : {}),
    },
    { authorization: `Bearer ${merchant.token}` },
  );
  if (response.status !== 200) {
    throw new Error(`store registration failed (${response.status}): ${JSON.stringify(response.body)}`);
  }
  return response.body as RegisteredStore;
}

export interface RegisterStoreDirectDeps {
  readonly stores: StoreRepository;
  readonly catalog: CatalogRepository;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/**
 * Registers a store through the real `RegisterStore` use case for suites that compose the app
 * without signing an account in. The store owner is a synthetic merchant: the suites that use
 * this only need the store row, never the seller's session.
 */
export async function registerStoreDirect(
  deps: RegisterStoreDirectDeps,
  options: StoreRegistration & { readonly merchantId?: MerchantId } = {},
): Promise<RegisteredStore & { readonly store: Store }> {
  const useCase = new RegisterStore({
    stores: deps.stores,
    catalog: deps.catalog,
    clock: deps.clock,
    ids: deps.ids,
    catalogTemplateStoreIds: [],
  });
  const registered = await useCase.execute({
    merchantId: options.merchantId ?? toMerchantId('merchant-team'),
    name: options.name ?? 'Tienda del equipo',
    branch: null,
    ...(options.entryCode === undefined ? {} : { entryCode: options.entryCode }),
  });
  if (!registered.ok) throw new Error(`store registration failed: ${registered.error}`);
  const { store } = registered.value;
  return { id: store.id, entryCode: store.entryCode, name: store.name, store };
}

export interface StoreCredentials {
  readonly apiKey: string;
  readonly webhookSecret: string;
  readonly apiKeyId?: string | null;
  readonly bankAccountId?: string | null;
  readonly codiStatus?: CodiStatus | null;
  readonly paymentMode?: PaymentMode;
}

/**
 * Connects the merchant's own pey account to a registered store, the way `/alta/pagos/:storeId`
 * does: the snapshot keeps identifiers only, the API key and `whsec_…` live in the secret store.
 * The suite's allowlist decides whether the store may charge for real.
 */
export async function connectStoreAccount(
  deps: { readonly stores: StoreRepository; readonly secrets: SecretStore },
  store: RegisteredStore,
  credentials: StoreCredentials,
): Promise<Store> {
  const current = await deps.stores.findById(storeId(store.id));
  if (current === null) throw new Error(`store ${store.id} was not persisted`);
  const account = paymentAccount({
    provider: 'pey',
    apiKeyId: credentials.apiKeyId ?? null,
    bankAccountId: credentials.bankAccountId ?? null,
    secretRef: defaultSecretRef(current.id),
    codiStatus: credentials.codiStatus ?? null,
    connectedAt: new Date('2026-12-02T12:00:00.000Z'),
  });
  if (!account.ok) throw new Error(`could not build the payment account: ${account.error}`);
  const mode = credentials.paymentMode ?? 'live';
  await deps.stores.save(current.connectPaymentAccount(account.value).withPaymentMode(mode));
  const refs = paymentAccountSecretRefs(account.value);
  await deps.secrets.put(refs.apiKey, credentials.apiKey);
  await deps.secrets.put(refs.webhookSecret, credentials.webhookSecret);
  return (await deps.stores.findById(storeId(store.id))) ?? current;
}
