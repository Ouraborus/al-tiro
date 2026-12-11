import type { MerchantProductDto } from '@al-tiro/contracts';
import { BARCODES } from '@al-tiro/testing';
import type { BarcodeScanner, ScannerFailure, ScannerSession } from '../../services/scanner/barcode-scanner';
import { describe, expect, it, vi } from 'vitest';
import type { AppServices } from '../../app/composition-root';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { signInTestMerchant, testServices } from '../../app/test-support';
import { esMX } from '../../i18n/es-MX';
import { HttpMerchantApi } from '../../services/api/merchant-api';
import { InMemoryMerchantApi } from '../../services/api/in-memory-merchant-api';
import { defineElements } from '../../ui';
import { merchantProductsFeature } from './index';
import {
  MAX_RECENT_PRODUCTS,
  chooseStore,
  filterProducts,
  formatPriceInput,
  parsePriceInput,
  rememberSaved,
} from './merchant-products-state';
import { MerchantProductsService } from './merchant-products.service';
import { MerchantProductsView } from './merchant-products-view';

defineElements();
if (!customElements.get('at-merchant-products')) {
  customElements.define('at-merchant-products', MerchantProductsView);
}

const copy = esMX.merchantProducts;
const KNOWN = BARCODES.ean13;
const UNKNOWN = BARCODES.ean8;

const aProduct = (overrides: Partial<MerchantProductDto> = {}): MerchantProductDto => ({
  id: `store-1-bc-${KNOWN}`,
  name: 'Leche entera 1 L',
  pricing: 'unit',
  priceCentavos: 2_650,
  barcode: KNOWN,
  itemCode: null,
  tax: null,
  taxConfirmedAt: null,
  ...overrides,
});

/** The merchant API with a signed-in seller and one owned store. */
const signedInWithStore = async (
  options: ConstructorParameters<typeof InMemoryMerchantApi>[0] = {},
  barcodeScanner?: BarcodeScanner,
) => {
  const merchantApi = new InMemoryMerchantApi(options);
  const setup = testServices(true, 'granted', null, {
    merchantApi,
    ...(barcodeScanner ? { barcodeScanner } : {}),
  });
  await signInTestMerchant(merchantApi, setup.services);
  const created = await merchantApi.createStore({ name: 'Abarrotes de Katia' });
  if (!created.ok) throw new Error(`store creation failed: ${created.error}`);
  setup.services.merchantStoreRecord.save(created.value);
  return { ...setup, merchantApi, store: created.value };
};

const mountView = (
  services: AppServices,
  options: { readonly query?: string; readonly toast?: (message: string) => void } = {},
) => {
  const view = document.createElement('at-merchant-products') as MerchantProductsView;
  const navigate = vi.fn(() => Promise.resolve());
  const toast = options.toast ?? vi.fn();
  const context: ViewContext = {
    params: {},
    query: new URLSearchParams(options.query ?? ''),
    strings: esMX,
    services,
    navigate,
    toast,
  };
  view.context = context;
  document.body.replaceChildren(view);
  return { view, navigate, toast };
};

/** Waits for the first load to paint the screen body. */
const settle = async (view: HTMLElement) => {
  await vi.waitFor(() => {
    expect(
      view.querySelector('.merchant-products__content, .merchant-products__empty, .merchant-products__error'),
    ).not.toBeNull();
  });
};

const openManual = (view: HTMLElement) => {
  view.querySelector<HTMLButtonElement>('.merchant-products__manual')?.click();
};
const manualDialog = (view: HTMLElement): HTMLDialogElement | null =>
  view.querySelector<HTMLDialogElement>('.merchant-products__manual-dialog');
const sheetDialog = (view: HTMLElement): HTMLDialogElement | null =>
  view.querySelector<HTMLDialogElement>('.merchant-products__sheet-dialog');
const removeDialog = (view: HTMLElement): HTMLDialogElement | null =>
  view.querySelector<HTMLDialogElement>('.merchant-products__remove-dialog');

/** Opens the edit sheet of an existing product from the catalog list. */
const openEditFromList = async (view: HTMLElement) => {
  view.querySelector<HTMLButtonElement>('.merchant-products__list-open')?.click();
  await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(true));
};

/** Clicks the destructive action of the edit sheet and waits for the confirmation. */
const openRemoveConfirm = async (view: HTMLElement): Promise<HTMLDialogElement> => {
  sheetDialog(view)?.querySelector<HTMLButtonElement>('.merchant-products__remove')?.click();
  await vi.waitFor(() => expect(removeDialog(view)?.open).toBe(true));
  const dialog = removeDialog(view);
  if (!dialog) throw new Error('the remove confirmation did not open');
  return dialog;
};

/** Types a code in the manual sheet and submits it. */
const typeCode = async (view: HTMLElement, code: string) => {
  openManual(view);
  const dialog = manualDialog(view);
  if (!dialog) throw new Error('the manual sheet did not open');
  const input = dialog.querySelector<HTMLInputElement>('.merchant-products__code-input');
  if (!input) throw new Error('the code input is missing');
  input.value = code;
  dialog.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
  await vi.waitFor(() => expect(sheetDialog(view)?.open || manualDialog(view)?.open).toBe(true));
};

const fillSheet = (view: HTMLElement, values: { readonly name?: string; readonly price?: string }) => {
  const dialog = sheetDialog(view);
  if (!dialog) throw new Error('the product sheet did not open');
  if (values.name !== undefined) {
    const name = dialog.querySelector<HTMLInputElement>('.merchant-products__name');
    if (!name) throw new Error('the name input is missing');
    name.value = values.name;
  }
  if (values.price !== undefined) {
    const price = dialog.querySelector<HTMLInputElement>('.merchant-products__price');
    if (!price) throw new Error('the price input is missing');
    price.value = values.price;
  }
};

const submitSheet = (view: HTMLElement) => {
  const dialog = sheetDialog(view);
  if (!dialog) throw new Error('the product sheet did not open');
  dialog.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
};

/** A camera whose `start()` resolves only when the test says so (the race the screen must win). */
class DeferredSession implements ScannerSession {
  readonly torch = null;
  stopped = false;
  paused = false;

  pause(): void {
    this.paused = true;
  }
  resume(): void {
    this.paused = false;
  }
  stop(): void {
    this.stopped = true;
  }
}

class DeferredScanner implements BarcodeScanner {
  starts = 0;
  readonly sessions: DeferredSession[] = [];
  private readonly pending: ((result: { ok: true; value: ScannerSession }) => void)[] = [];

  start(): Promise<{ ok: true; value: ScannerSession } | { ok: false; error: ScannerFailure }> {
    this.starts += 1;
    return new Promise((resolve) => {
      this.pending.push(resolve as (result: { ok: true; value: ScannerSession }) => void);
    });
  }

  /** Resolves the oldest pending start with a running session, and returns it. */
  resolveNext(): DeferredSession {
    const session = new DeferredSession();
    this.sessions.push(session);
    this.pending.shift()?.({ ok: true, value: session });
    return session;
  }
}

describe('merchant products state', () => {
  it('parses a price only through Money, accepting a comma as the decimal separator', () => {
    expect(parsePriceInput('34.5')).toEqual({ ok: true, centavos: 3_450 });
    expect(parsePriceInput('34,50')).toEqual({ ok: true, centavos: 3_450 });
    expect(parsePriceInput(' 34.50 ')).toEqual({ ok: true, centavos: 3_450 });
    expect(parsePriceInput('99999.99')).toEqual({ ok: true, centavos: 9_999_999 });
    expect(parsePriceInput('0')).toEqual({ ok: false, reason: 'zero' });
    expect(parsePriceInput('0.00')).toEqual({ ok: false, reason: 'zero' });
    expect(parsePriceInput('abc')).toEqual({ ok: false, reason: 'invalid' });
    expect(parsePriceInput('34.505')).toEqual({ ok: false, reason: 'invalid' });
    expect(parsePriceInput('')).toEqual({ ok: false, reason: 'empty' });
    // Above MXN 99,999.99 is almost certainly a mistyped decimal point.
    expect(parsePriceInput('100000')).toEqual({ ok: false, reason: 'too-high' });
    expect(parsePriceInput('1000000')).toEqual({ ok: false, reason: 'too-high' });
  });

  it('prefills the price with the exact decimal text, never a rounded float', () => {
    expect(formatPriceInput(3_450)).toBe('34.50');
    expect(formatPriceInput(2_650)).toBe('26.50');
    expect(formatPriceInput(99_999_99)).toBe('99999.99');
  });

  it('filters the list by name or barcode, case-insensitively', () => {
    const products = [
      aProduct(),
      aProduct({ id: 'p-pan', name: 'Pan de caja', barcode: BARCODES.ean8, priceCentavos: 4_200 }),
      aProduct({ id: 'p-jitomate', name: 'Jitomate saladet', barcode: null, pricing: 'weighted' }),
    ];
    expect(filterProducts(products, '')).toHaveLength(3);
    expect(filterProducts(products, 'leche').map((p) => p.id)).toEqual([products[0]?.id]);
    expect(filterProducts(products, 'PAN').map((p) => p.id)).toEqual(['p-pan']);
    expect(filterProducts(products, BARCODES.ean8).map((p) => p.id)).toEqual(['p-pan']);
    expect(filterProducts(products, 'jitomate').map((p) => p.id)).toEqual(['p-jitomate']);
    expect(filterProducts(products, 'queso')).toEqual([]);
  });

  it('keeps the last 20 saved products, newest first, without duplicates', () => {
    let recent: readonly MerchantProductDto[] = [];
    for (let i = 0; i < MAX_RECENT_PRODUCTS + 5; i += 1) {
      recent = rememberSaved(recent, aProduct({ id: `p-${i}`, name: `Producto ${i}` }));
    }
    expect(recent).toHaveLength(MAX_RECENT_PRODUCTS);
    expect(recent[0]?.id).toBe(`p-${MAX_RECENT_PRODUCTS + 4}`);
    expect(recent.at(-1)?.id).toBe('p-5');

    // Editing a product again moves it to the top instead of duplicating the row.
    recent = rememberSaved(recent, aProduct({ id: 'p-10', name: 'Producto 10' }));
    expect(recent).toHaveLength(MAX_RECENT_PRODUCTS);
    expect(recent[0]?.id).toBe('p-10');
  });

  it('picks the preferred store only when the API list contains it', () => {
    const stores = [
      { id: 'store-1', name: 'A' },
      { id: 'store-2', name: 'B' },
    ] as never;
    expect(chooseStore(stores, 'store-2')?.id).toBe('store-2');
    expect(chooseStore(stores, 'store-9')?.id).toBe('store-1');
    expect(chooseStore(stores, null)?.id).toBe('store-1');
    expect(chooseStore([], 'store-1')).toBeNull();
  });
});

describe('merchant products service', () => {
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  const serviceWith = (respond: (url: string, init: RequestInit) => Response) => {
    const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
      Promise.resolve(respond(String(input), init ?? {})),
    );
    const merchantApi = new HttpMerchantApi({ baseUrl: 'https://api.test', fetch });
    const { services } = testServices(true, 'granted', null, { merchantApi });
    services.merchantSession.save({
      token: 'token',
      expiresAt: '2099-01-01T00:00:00.000Z',
      merchant: { id: 'merchant-1', name: 'Katia', email: 'k@ejemplo.mx', role: 'seller', storeId: null },
    });
    return { service: new MerchantProductsService(services), fetch };
  };

  it('asks for a product by barcode with the store and the exact code in the URL', async () => {
    const { service, fetch } = serviceWith(() => json(200, aProduct()));
    const result = await service.getByBarcode('store-1', KNOWN);
    expect(result.kind).toBe('found');
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe(`https://api.test/v1/merchant/stores/store-1/products/by-barcode/${KNOWN}`);
    expect(init?.method).toBe('GET');
    expect(init?.body).toBeUndefined();
  });

  it('maps a 404 to not-found and a 422 to an invalid code', async () => {
    const notFound = serviceWith(() => json(404, { error: { code: 'product-not-found', message: 'x' } }));
    expect((await notFound.service.getByBarcode('store-1', KNOWN)).kind).toBe('not-found');

    const invalid = serviceWith(() => json(422, { error: { code: 'invalid-barcode', message: 'x' } }));
    expect((await invalid.service.getByBarcode('store-1', '123')).kind).toBe('invalid-code');
  });

  it('saves with an integer priceCentavos body, never a float or a formatted string', async () => {
    const { service, fetch } = serviceWith(() => json(201, aProduct({ priceCentavos: 3_450 })));
    const result = await service.save('store-1', KNOWN, 'Leche entera 1 L', {
      ok: true,
      centavos: 3_450,
    });
    expect(result).toMatchObject({ kind: 'saved', created: true });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe(`https://api.test/v1/merchant/stores/store-1/products/by-barcode/${KNOWN}`);
    expect(init?.method).toBe('PUT');
    expect(init?.headers).toMatchObject({ 'content-type': 'application/json' });
    expect(init?.body).toBe(JSON.stringify({ name: 'Leche entera 1 L', priceCentavos: 3_450 }));
    expect(String(init?.body)).not.toContain('.');
  });

  it('lists every product of the store', async () => {
    const { service, fetch } = serviceWith(() => json(200, { products: [aProduct()], missingTax: 1 }));
    const result = await service.listProducts('store-1');
    expect(result).toMatchObject({ ok: true, missingTax: 1 });
    expect(String(fetch.mock.calls[0]?.[0])).toBe('https://api.test/v1/merchant/stores/store-1/products');
  });

  it('removes a product with DELETE and no body, mapping 204 to removed', async () => {
    const { service, fetch } = serviceWith(() => new Response(null, { status: 204 }));
    const result = await service.remove('store-1', KNOWN);
    expect(result).toEqual({ kind: 'removed' });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe(`https://api.test/v1/merchant/stores/store-1/products/by-barcode/${KNOWN}`);
    expect(init?.method).toBe('DELETE');
    expect(init?.body).toBeUndefined();
  });

  it('treats a product the API no longer has as already removed', async () => {
    const { service } = serviceWith(() => json(404, { error: { code: 'product-not-found', message: 'x' } }));
    expect(await service.remove('store-1', KNOWN)).toEqual({ kind: 'removed' });
  });
});

describe('merchant products view', () => {
  const mount = async (
    options: {
      readonly products?: readonly MerchantProductDto[];
      readonly query?: string;
      readonly barcodeScanner?: BarcodeScanner;
    } = {},
  ) => {
    const setup = await signedInWithStore({}, options.barcodeScanner);
    if (options.products) setup.merchantApi.seedProducts(setup.store.id, options.products);
    const toast = vi.fn();
    const mounted = mountView(setup.services, {
      ...(options.query === undefined ? {} : { query: options.query }),
      toast,
    });
    await settle(mounted.view);
    return { ...setup, ...mounted };
  };

  it('registers the screen for sellers at /panel/productos behind the seller role', () => {
    expect(merchantProductsFeature.id).toBe('merchant-products');
    expect(merchantProductsFeature.path).toBe('/panel/productos');
    expect(merchantProductsFeature.access).toBe('seller');
    expect(PATHS.merchantProducts('store-1')).toBe('/panel/productos?tienda=store-1');
  });

  it('shows the store name, the loaded products and an empty "Cargados hoy" list', async () => {
    const { view, store } = await mount({ products: [aProduct()] });
    expect(view.querySelector('.at-band h1')?.textContent).toBe(copy.heading);
    expect(view.querySelector('.merchant-products__store')?.textContent).toBe(store.name);
    expect(view.querySelector('.merchant-products__list-row')?.textContent).toContain('Leche entera 1 L');
    expect(view.querySelector('.merchant-products__recent-empty')?.textContent).toBe(copy.recent.empty);
    // The primary action is the last control, in the thumb zone.
    expect(view.querySelector('.merchant-products__actions .at-button--primary')?.textContent).toContain(
      copy.scan,
    );
  });

  it('opens the new-product sheet for a 404 and focuses the first empty field', async () => {
    const { view } = await mount();
    await typeCode(view, UNKNOWN);
    await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(true));
    const dialog = sheetDialog(view);
    expect(dialog?.querySelector('.merchant-products__sheet-title')?.textContent).toBe(
      copy.sheet.createHeading,
    );
    expect(dialog?.querySelector('.merchant-products__barcode')?.textContent).toContain(UNKNOWN);
    // Create mode: the name is the first empty field.
    expect(document.activeElement).toBe(dialog?.querySelector('.merchant-products__name'));
  });

  it('opens the edit sheet with the name and price prefilled for a 200', async () => {
    const { view } = await mount({ products: [aProduct({ priceCentavos: 2_650 })] });
    await typeCode(view, KNOWN);
    await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(true));
    const dialog = sheetDialog(view);
    expect(dialog?.querySelector('.merchant-products__sheet-title')?.textContent).toBe(
      copy.sheet.editHeading,
    );
    expect(dialog?.querySelector<HTMLInputElement>('.merchant-products__name')?.value).toBe(
      'Leche entera 1 L',
    );
    expect(dialog?.querySelector<HTMLInputElement>('.merchant-products__price')?.value).toBe('26.50');
    expect(dialog?.querySelector('.merchant-products__submit')?.textContent).toBe(copy.sheet.saveEdit);
  });

  it('keeps the scan sheet open with an inline error for an invalid code (422)', async () => {
    const { view } = await mount();
    await typeCode(view, '123');
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-products__manual-error')?.textContent).toBe(copy.invalidCode),
    );
    expect(manualDialog(view)?.open).toBe(true);
    expect(sheetDialog(view)?.open).toBe(false);
  });

  it('saves a new product: toast announced, sheet closed and the product in "Cargados hoy"', async () => {
    const { view, toast } = await mount();
    await typeCode(view, UNKNOWN);
    await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(true));
    fillSheet(view, { name: 'Pan de caja', price: '42.50' });
    submitSheet(view);

    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('Listo: Pan de caja a $42.50'));
    await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(false));
    const recent = view.querySelector('.merchant-products__recent-row');
    expect(recent?.textContent).toContain('Pan de caja');
    expect(recent?.textContent).toContain('$42.50');
  });

  it('reprices an existing product keeping its identity', async () => {
    const { view, merchantApi, store } = await mount({ products: [aProduct()] });
    await typeCode(view, KNOWN);
    await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(true));
    fillSheet(view, { price: '29.90' });
    submitSheet(view);

    await vi.waitFor(() => expect(view.querySelector('.merchant-products__recent-row')).not.toBeNull());
    const saved = await merchantApi.listProducts(store.id);
    if (!saved.ok) throw new Error(saved.error);
    expect(saved.value.products).toHaveLength(1);
    expect(saved.value.products[0]).toMatchObject({ id: `store-1-bc-${KNOWN}`, priceCentavos: 2_990 });
  });

  it('answers the field validation messages without calling the API', async () => {
    const { view, merchantApi } = await mount();
    const saves = vi.spyOn(merchantApi, 'saveProductByBarcode');
    await typeCode(view, UNKNOWN);
    await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(true));

    fillSheet(view, { name: '   ', price: '34.50' });
    submitSheet(view);
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-products__name-error')?.textContent).toBe(copy.validation.name),
    );

    fillSheet(view, { name: 'Pan', price: '0' });
    submitSheet(view);
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-products__price-error')?.textContent).toBe(
        copy.validation.priceZero,
      ),
    );

    fillSheet(view, { name: 'Pan', price: 'abc' });
    submitSheet(view);
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-products__price-error')?.textContent).toBe(
        copy.validation.priceInvalid,
      ),
    );

    fillSheet(view, { name: 'Pan', price: '100000' });
    submitSheet(view);
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-products__price-error')?.textContent).toBe(
        copy.validation.priceTooHigh,
      ),
    );
    expect(saves).not.toHaveBeenCalled();
  });

  it('closes the sheet with Escape and returns focus to the scan button', async () => {
    const { view } = await mount();
    const scan = view.querySelector<HTMLButtonElement>('.merchant-products__scan');
    scan?.focus();
    await typeCode(view, UNKNOWN);
    await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(true));
    const dialog = sheetDialog(view);
    dialog?.dispatchEvent(new Event('cancel'));

    expect(dialog?.open).toBe(false);
    expect(document.activeElement).toBe(scan);
  });

  it('keeps the camera ready for the next product after a save', async () => {
    const { view, scanner } = await mount();
    view.querySelector<HTMLButtonElement>('.merchant-products__scan')?.click();
    await vi.waitFor(() => expect(scanner.running).toBe(true));
    const cameraDialog = view.querySelector<HTMLDialogElement>('.merchant-products__camera-dialog');
    expect(cameraDialog?.open).toBe(true);

    scanner.read(UNKNOWN);
    await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(true));
    fillSheet(view, { name: 'Pan de caja', price: '42.50' });
    submitSheet(view);
    await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(false));

    // The camera stayed open and keeps reading: the next code opens a new sheet.
    expect(scanner.running).toBe(true);
    expect(cameraDialog?.open).toBe(true);
    scanner.read(KNOWN);
    await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(true));
    expect(scanner.starts).toBe(1);
  });

  it('filters the full list with the search box', async () => {
    const { view } = await mount({
      products: [
        aProduct(),
        aProduct({ id: 'p-pan', name: 'Pan de caja', barcode: BARCODES.ean8, priceCentavos: 4_200 }),
      ],
    });
    const search = view.querySelector<HTMLInputElement>('.merchant-products__search');
    if (!search) throw new Error('missing search input');
    search.value = 'pan';
    search.dispatchEvent(new Event('input'));
    await vi.waitFor(() => {
      expect(view.querySelectorAll('.merchant-products__list-row')).toHaveLength(1);
      expect(view.querySelector('.merchant-products__list-row')?.textContent).toContain('Pan de caja');
    });
  });

  it('opens the edit sheet from the full list too', async () => {
    const { view } = await mount({ products: [aProduct()] });
    view.querySelector<HTMLButtonElement>('.merchant-products__list-open')?.click();
    await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(true));
    expect(sheetDialog(view)?.querySelector('.merchant-products__sheet-title')?.textContent).toBe(
      copy.sheet.editHeading,
    );
  });

  it('saves the edited name of an existing product', async () => {
    const { view, merchantApi, store } = await mount({ products: [aProduct()] });
    await openEditFromList(view);
    fillSheet(view, { name: 'Leche entera light 1 L' });
    submitSheet(view);

    await vi.waitFor(() => expect(merchantApi.productSaves).toHaveLength(1));
    expect(merchantApi.productSaves[0]).toMatchObject({
      storeId: store.id,
      barcode: KNOWN,
      input: { name: 'Leche entera light 1 L', priceCentavos: 2_650 },
    });
    const saved = await merchantApi.listProducts(store.id);
    if (!saved.ok) throw new Error(saved.error);
    expect(saved.value.products[0]?.name).toBe('Leche entera light 1 L');
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-products__list-row')?.textContent).toContain(
        'Leche entera light 1 L',
      ),
    );
  });

  it('asks for confirmation before removing an existing product', async () => {
    const { view, merchantApi } = await mount({ products: [aProduct()] });
    await openEditFromList(view);

    const remove = sheetDialog(view)?.querySelector<HTMLButtonElement>('.merchant-products__remove');
    expect(remove?.textContent).toBe(copy.remove.action);
    expect(remove?.className).toContain('at-button--danger');

    const dialog = await openRemoveConfirm(view);
    expect(dialog.querySelector('.merchant-products__remove-title')?.textContent).toBe(
      copy.remove.title('Leche entera 1 L'),
    );
    expect(dialog.querySelector('.merchant-products__remove-body')?.textContent).toBe(copy.remove.body);
    expect(dialog.querySelector('[data-action="confirm-remove"]')?.textContent).toBe(copy.remove.confirm);
    expect(dialog.querySelector('.merchant-products__cancel-remove')?.textContent).toBe(copy.remove.cancel);
    expect(document.activeElement).toBe(dialog.querySelector('.merchant-products__cancel-remove'));
    // Opening the confirmation alone never removes anything.
    expect(merchantApi.productRemovals).toHaveLength(0);
  });

  it('does not offer removal while creating a new product', async () => {
    const { view } = await mount();
    await typeCode(view, UNKNOWN);
    await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(true));
    expect(sheetDialog(view)?.querySelector('.merchant-products__remove')).toBeNull();
  });

  it('closes the confirmation on Cancelar without removing the product', async () => {
    const { view, merchantApi } = await mount({ products: [aProduct()] });
    await openEditFromList(view);
    const dialog = await openRemoveConfirm(view);

    dialog.querySelector<HTMLButtonElement>('.merchant-products__cancel-remove')?.click();

    await vi.waitFor(() => expect(removeDialog(view)?.open).toBe(false));
    expect(merchantApi.productRemovals).toHaveLength(0);
    // The edit sheet survives: Cancelar only dismisses the confirmation.
    expect(sheetDialog(view)?.open).toBe(true);
  });

  it('removes the product only after confirming and drops it from both lists', async () => {
    const { view, merchantApi, store, toast } = await mount({ products: [aProduct()] });
    // Save it once so "Cargados hoy" holds the row as well as the full catalog.
    await openEditFromList(view);
    submitSheet(view);
    await vi.waitFor(() => expect(view.querySelector('.merchant-products__recent-row')).not.toBeNull());

    view.querySelector<HTMLButtonElement>('.merchant-products__recent-row')?.click();
    await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(true));
    const dialog = await openRemoveConfirm(view);
    dialog.querySelector<HTMLButtonElement>('[data-action="confirm-remove"]')?.click();

    await vi.waitFor(() => expect(merchantApi.productRemovals).toHaveLength(1));
    expect(merchantApi.productRemovals[0]).toEqual({ storeId: store.id, barcode: KNOWN });
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('Quitaste Leche entera 1 L del catálogo'));
    await vi.waitFor(() => expect(removeDialog(view)?.open).toBe(false));
    expect(sheetDialog(view)?.open).toBe(false);
    // The refresh from the API leaves both lists without the product.
    await vi.waitFor(() => expect(view.querySelector('.merchant-products__list-row')).toBeNull());
    expect(view.querySelector('.merchant-products__recent-row')).toBeNull();
    const products = await merchantApi.listProducts(store.id);
    if (!products.ok) throw new Error(products.error);
    expect(products.value.products).toHaveLength(0);
  });

  it('keeps the form filled with a retry when the save fails', async () => {
    const { view, merchantApi } = await mount();
    await typeCode(view, UNKNOWN);
    await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(true));
    merchantApi.fail = 'internal-error';
    fillSheet(view, { name: 'Pan de caja', price: '42.50' });
    submitSheet(view);

    await vi.waitFor(() => expect(sheetDialog(view)?.querySelector('at-error-state')).not.toBeNull());
    // A failed save never clears what the seller typed.
    expect(sheetDialog(view)?.querySelector<HTMLInputElement>('.merchant-products__name')?.value).toBe(
      'Pan de caja',
    );
    expect(
      sheetDialog(view)?.querySelector<HTMLButtonElement>('.at-error__actions button')?.textContent,
    ).toContain(copy.retry);
  });

  it('sends a rejected session to the unified login', async () => {
    const setup = await signedInWithStore();
    setup.merchantApi.unauthorized = true;
    const { navigate } = mountView(setup.services);
    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true }),
    );
  });

  it('shows the create-store empty state when the account has no stores', async () => {
    const merchantApi = new InMemoryMerchantApi();
    const setup = testServices(true, 'granted', null, { merchantApi });
    await signInTestMerchant(merchantApi, setup.services);
    const { view } = mountView(setup.services);
    await settle(view);
    expect(view.querySelector('.merchant-products__empty')?.textContent).toContain(copy.noStore.heading);
  });

  /* ---------- Review-fix regressions ---------- */

  it('renders the error and retries the whole start when the first store-list read fails', async () => {
    const setup = await signedInWithStore();
    setup.merchantApi.fail = 'internal-error';
    const { view } = mountView(setup.services);
    // A failed listStores used to leave a blank content area: it must show the error and a retry.
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-products__error at-error-state')).not.toBeNull(),
    );
    expect(view.querySelector('.merchant-products__content')).toBeNull();

    setup.merchantApi.fail = null;
    const retry = view.querySelector<HTMLButtonElement>('.at-error__actions button');
    expect(retry?.textContent).toBe(copy.retry);
    retry?.click();
    // The retry starts over (listStores first), because no store was selected yet.
    await vi.waitFor(() => expect(view.querySelector('.merchant-products__content')).not.toBeNull());
    expect(view.querySelector('.merchant-products__recent-empty')?.textContent).toBe(copy.recent.empty);
  });

  it('starts the camera once on a double tap and ignores taps while opening', async () => {
    const deferred = new DeferredScanner();
    const { view } = await mount({ barcodeScanner: deferred });
    const scan = view.querySelector<HTMLButtonElement>('.merchant-products__scan');
    scan?.click();
    scan?.click();
    await vi.waitFor(() => expect(deferred.starts).toBe(1));
    expect(scan?.disabled).toBe(true);

    scan?.click();
    expect(deferred.starts).toBe(1);
    deferred.resolveNext();
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-products__camera-stage')?.getAttribute('data-camera')).toBe(
        'live',
      ),
    );
    expect(deferred.starts).toBe(1);
    expect(scan?.disabled).toBe(false);
  });

  it('stops the camera session when the sheet closes while it is still opening', async () => {
    const deferred = new DeferredScanner();
    const { view } = await mount({ barcodeScanner: deferred });
    view.querySelector<HTMLButtonElement>('.merchant-products__scan')?.click();
    await vi.waitFor(() => expect(deferred.starts).toBe(1));

    // The seller gives up before getUserMedia/detector finished: the resolved stream is released.
    view.querySelector<HTMLButtonElement>('.merchant-products__camera-close')?.click();
    await vi.waitFor(() =>
      expect(view.querySelector<HTMLDialogElement>('.merchant-products__camera-dialog')?.open).toBe(false),
    );
    const session = deferred.resolveNext();
    await vi.waitFor(() => expect(session.stopped).toBe(true));
    expect(view.querySelector('.merchant-products__camera-stage')?.getAttribute('data-camera')).not.toBe(
      'live',
    );
  });

  it('says "no access" when a lookup is refused (403/404)', async () => {
    const { view, merchantApi } = await mount();
    merchantApi.fail = 'forbidden';
    await typeCode(view, UNKNOWN);
    await vi.waitFor(() =>
      expect(view.querySelector('.merchant-products__manual-error')?.textContent).toBe(copy.noAccess.short),
    );
    expect(sheetDialog(view)?.open).toBe(false);
  });

  it('says "no access" with the store-list action when a save is refused', async () => {
    const { view, merchantApi } = await mount();
    await typeCode(view, UNKNOWN);
    await vi.waitFor(() => expect(sheetDialog(view)?.open).toBe(true));
    merchantApi.fail = 'forbidden';
    fillSheet(view, { name: 'Pan de caja', price: '34.50' });
    submitSheet(view);

    await vi.waitFor(() => expect(sheetDialog(view)?.querySelector('at-error-state')).not.toBeNull());
    const panel = sheetDialog(view)?.querySelector('at-error-state');
    expect(panel?.getAttribute('heading')).toBe(copy.noAccess.heading);
    const action = panel?.querySelector<HTMLAnchorElement>('.at-error__actions a');
    expect(action?.getAttribute('href')).toBe(PATHS.merchantMetrics);
    expect(action?.textContent).toBe(copy.noAccess.action);
  });

  it('shows weighed prices per kilogram with copy and an accessible name that keeps the price', async () => {
    const weighted = aProduct({
      id: 'p-jitomate',
      name: 'Jitomate saladet',
      pricing: 'weighted',
      barcode: null,
      priceCentavos: 3_290,
    });
    const { view } = await mount({ products: [aProduct(), weighted] });
    const rows = [...view.querySelectorAll<HTMLElement>('.merchant-products__list-row')];
    const weighed = rows.find((row) => row.textContent?.includes('Jitomate saladet'));
    const unit = rows.find((row) => row.textContent?.includes('Leche entera 1 L'));
    expect(weighed?.textContent).toContain(`$32.90 ${copy.perKilo}`);
    expect(unit?.getAttribute('aria-label')).toBe('Leche entera 1 L, $26.50');
    // Weighed products have no barcode: shown, not tappable.
    expect(weighed?.tagName).toBe('DIV');
  });
});
