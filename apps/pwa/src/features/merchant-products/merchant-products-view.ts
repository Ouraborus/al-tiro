import type { MerchantProductDto, MerchantStoreDto } from '@al-tiro/contracts';
import { createMenuTrigger } from '../../app/app-menu';
import { merchantDemoMode } from '../../app/demo-mode';
import {
  presentError,
  renderErrorState,
  type AppError,
  type ErrorAction,
  type ErrorCopy,
  type ErrorIcon,
} from '../../app/errors';
import type { FeatureView, ViewContext } from '../../app/feature';
import type { ScannerSession } from '../../services/scanner/barcode-scanner';
import { PATHS } from '../../app/paths';
import {
  announce,
  announcer,
  createBand,
  createEmptyState,
  createField,
  el,
  icon,
  type AtBottomSheet,
  type AtErrorState,
} from '../../ui';
import { MerchantProductsService } from './merchant-products.service';
import {
  chooseStore,
  filterProducts,
  firstEmptyField,
  formatPriceInput,
  parseBarcodeInput,
  parsePriceInput,
  priceLabel,
  rememberSaved,
} from './merchant-products-state';

type Copy = ViewContext['strings']['merchantProducts'];
type ScreenState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'noStore' }
  /** The API list had a store that the catalog read now refuses: access, not a retry. */
  | { readonly kind: 'noAccess' }
  | { readonly kind: 'error'; readonly error: AppError };

/** How a code reached the seller: the inline error has a different home for each. */
type CodeSource = 'camera' | 'manual';

/** What a barcode read means before the screen decides where to show it. */
type LookupOutcome =
  | { readonly kind: 'found'; readonly product: MerchantProductDto }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'invalid-code' }
  | { readonly kind: 'failed'; readonly failure: AppError }
  | { readonly kind: 'ignored' };

let PRODUCTS_VIEWS = 0;

const iconButton = (name: string, label: string, className: string): HTMLButtonElement => {
  const button = el('button', className);
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.append(icon(name));
  return button;
};

/**
 * The seller's catalog screen (`/panel/productos?tienda=<storeId>`, #334).
 *
 * The loop this screen exists for: scan a product's barcode, type its real name and price, save,
 * and the shopper can scan it right away. The camera stays open between products (it only pauses
 * while the sheet covers it), and the manual path does the same job when there is no camera.
 *
 * The full list comes from the existing products endpoint and is filtered client-side; every save
 * goes through the barcode endpoint, which is idempotent by code: a product is created once and
 * repriced in place, keeping its tax data. The screen never computes money: prices are parsed by
 * `Money` and sent as integer centavos.
 */
export class MerchantProductsView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: MerchantProductsService | null = null;
  private state: ScreenState = { kind: 'loading' };
  private stores: readonly MerchantStoreDto[] = [];
  private selected: MerchantStoreDto | null = null;
  private products: readonly MerchantProductDto[] = [];
  private recent: readonly MerchantProductDto[] = [];
  private missingTax = 0;
  private searchQuery = '';

  /** What the product sheet is editing; `null` means "new product". */
  private editing: MerchantProductDto | null = null;
  private editingBarcode: string | null = null;
  private busy = false;

  // The camera and its last read, so one code counts once while it stays in view.
  private camera: ScannerSession | null = null;
  /** A start is waiting on getUserMedia/detector: one request at a time, never two streams. */
  private cameraStarting = false;
  /** Invalidates a start that resolves after the sheet closed or another start took over. */
  private cameraGeneration = 0;
  private lastFrameCode: string | null = null;
  private lookupBusy = false;

  // Parts rebuilt in place (the camera video and the sheets are created once).
  private bandHost!: HTMLElement;
  private contentHost!: HTMLElement;
  private actionsHost!: HTMLElement;
  private announcerRegion!: HTMLElement;
  private cameraSheet!: AtBottomSheet;
  private cameraDialog!: HTMLDialogElement;
  private cameraStage!: HTMLElement;
  private cameraMessage!: HTMLElement;
  private video!: HTMLVideoElement;
  private manualSheet!: AtBottomSheet;
  private manualDialog!: HTMLDialogElement;
  private manualCode!: HTMLInputElement;
  private manualError!: HTMLElement;
  private manualProblem!: HTMLElement;
  private productSheet!: AtBottomSheet;
  private productDialog!: HTMLDialogElement;
  private sheetTitle!: HTMLElement;
  private sheetBody!: HTMLElement;
  private sheetBarcode!: HTMLElement;
  private nameInput!: HTMLInputElement;
  private priceInput!: HTMLInputElement;
  private nameError!: HTMLElement;
  private priceError!: HTMLElement;
  private sheetProblem!: HTMLElement;
  private submitButton!: HTMLButtonElement;
  private productForm!: HTMLFormElement;
  private removeButton!: HTMLButtonElement;
  private removeSheet!: AtBottomSheet;
  private removeDialog!: HTMLDialogElement;
  private removeTitle!: HTMLElement;
  private removeBody!: HTMLElement;
  private removeProblem!: HTMLElement;
  private removeConfirm!: HTMLButtonElement;
  private removeCancel!: HTMLButtonElement;

  /** The product the confirmation sheet would remove; `null` while no confirmation is open. */
  private removing: MerchantProductDto | null = null;

  /** The element focus goes back to when a sheet closes (the scan button, or the invoker). */
  private invoker: HTMLElement | null = null;
  /** The router focused the loading heading; the first data render still owes it that focus. */
  private pendingHeadingFocus = true;
  private cleanups: (() => void)[] = [];
  private readonly instanceId = String(PRODUCTS_VIEWS++);

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('merchant-products', 'at-screen');
    this.service = new MerchantProductsService(context.services);
    this.buildStatic();
    if (!this.service.session()) {
      void context.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
      return;
    }
    this.render();
    void this.start();

    // A hidden tab closes the camera (privacy, battery); returning opens it again only if the
    // camera sheet is the one on screen. The stream is never renegotiated while the sheet covers it.
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        this.stopCamera();
        return;
      }
      if (this.cameraDialog.open && !this.camera) void this.startCamera();
      else this.syncCamera();
    };
    document.addEventListener('visibilitychange', onVisibility);
    this.cleanups.push(() => document.removeEventListener('visibilitychange', onVisibility));
  }

  disconnectedCallback(): void {
    this.stopCamera();
    for (const cleanup of this.cleanups.splice(0)) cleanup();
  }

  // ---------------------------------------------------------------- boot and data

  /** Resolves the stores the seller owns, picks one and loads its catalog. */
  private async start(): Promise<void> {
    const service = this.service;
    if (!service) return;
    this.setState({ kind: 'loading' });
    const result = await service.listStores();
    if (!this.isConnected) return;
    if (!result.ok) {
      if (result.error === 'session') {
        void this.context?.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
        return;
      }
      this.setState({ kind: 'error', error: result.failure });
      return;
    }

    this.stores = result.stores;
    const preferred = this.context?.query.get('tienda') ?? service.selectedStoreId();
    const selected = chooseStore(result.stores, preferred);
    if (!selected) {
      this.selected = null;
      this.setState({ kind: 'noStore' });
      return;
    }
    this.select(selected);
    await this.loadProducts();
  }

  /** Remembers the store on this device and tells the shell which demo notice applies (#213). */
  private select(store: MerchantStoreDto): void {
    this.selected = store;
    this.service?.rememberStore(store.id);
    // HACKATHON(#31): remove after Hackatón México 2026
    this.context?.services.bus.emit('demo-mode', merchantDemoMode([store]));
  }

  private async loadProducts(): Promise<void> {
    const store = this.selected;
    const service = this.service;
    if (!store || !service) return;
    this.setState({ kind: 'loading' });
    const result = await service.listProducts(store.id);
    if (!this.isConnected) return;
    if (!result.ok) {
      if (result.error === 'session') {
        void this.context?.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
        return;
      }
      // A store that disappeared from the account is an access problem, not a retry problem.
      if (result.failure.code === 'store-not-found' || result.failure.code === 'forbidden') {
        this.selected = null;
        this.setState({ kind: 'noAccess' });
        return;
      }
      this.setState({ kind: 'error', error: result.failure });
      return;
    }
    this.products = result.products;
    this.missingTax = result.missingTax;
    this.setState({ kind: 'ready' });
  }

  private setState(state: ScreenState): void {
    this.state = state;
    if (this.isConnected) this.render();
  }

  // ---------------------------------------------------------------- static shells

  /** The parts that never change identity: hosts, sheets and the live region. */
  private buildStatic(): void {
    this.bandHost = el('div', 'merchant-products__band-host');
    this.contentHost = el('div', 'merchant-products__content-host');
    this.actionsHost = el('div', 'merchant-products__actions');
    this.announcerRegion = announcer();
    this.buildCameraSheet();
    this.buildManualSheet();
    this.buildProductSheet();
    this.buildRemoveSheet();
    this.replaceChildren(
      this.bandHost,
      this.contentHost,
      this.actionsHost,
      this.cameraSheet,
      this.manualSheet,
      this.productSheet,
      this.removeSheet,
      this.announcerRegion,
    );
  }

  /** Wires a sheet's close/cancel lifecycle: cleanup plus focus back to the invoker. */
  private prepareSheet(
    sheet: AtBottomSheet,
    dialog: HTMLDialogElement,
    onClose: () => void,
    restore: () => void = () => this.restoreFocus(),
  ): void {
    dialog.addEventListener('cancel', (event) => {
      // The browser would close it itself; doing it here keeps the same path in tests and in
      // engines that do not implement `closedby`, and lets the camera resume deterministically.
      event.preventDefault();
      sheet.close();
      restore();
    });
    dialog.addEventListener('close', () => {
      onClose();
      restore();
    });
  }

  private buildCameraSheet(): void {
    this.cameraSheet = document.createElement('at-bottom-sheet') as AtBottomSheet;
    this.cameraSheet.className = 'merchant-products__camera';
    this.cameraDialog = document.createElement('dialog');
    this.cameraDialog.className = 'merchant-products__camera-dialog';
    this.cameraDialog.setAttribute('aria-labelledby', `merchant-products-camera-${this.instanceId}`);

    this.cameraStage = el('div', 'merchant-products__camera-stage');
    this.cameraStage.dataset['camera'] = 'starting';
    this.video = el('video', 'merchant-products__video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.setAttribute('aria-hidden', 'true');

    const head = el('div', 'merchant-products__camera-head');
    const title = el('h2', 'merchant-products__camera-title');
    title.id = `merchant-products-camera-${this.instanceId}`;
    const copy = this.strings?.merchantProducts.camera;
    title.textContent = copy?.heading ?? '';
    head.append(
      title,
      iconButton('close', copy?.close ?? '', 'at-icon-button merchant-products__camera-close'),
    );
    head.append(el('p', 'merchant-products__camera-hint', copy?.hint ?? ''));

    this.cameraMessage = el('div', 'merchant-products__camera-message');
    this.cameraMessage.hidden = true;
    this.cameraStage.append(this.video, head, this.cameraMessage);
    this.cameraDialog.append(this.cameraStage);
    this.cameraSheet.append(this.cameraDialog);

    this.cameraDialog.querySelector('.merchant-products__camera-close')?.addEventListener('click', () => {
      this.closeSheet(this.cameraSheet);
    });
    this.prepareSheet(this.cameraSheet, this.cameraDialog, () => this.stopCamera());
  }

  private buildManualSheet(): void {
    this.manualSheet = document.createElement('at-bottom-sheet') as AtBottomSheet;
    this.manualSheet.className = 'merchant-products__manual';
    this.manualDialog = document.createElement('dialog');
    this.manualDialog.className = 'merchant-products__manual-dialog';
    this.manualDialog.setAttribute('aria-labelledby', `merchant-products-manual-${this.instanceId}`);

    const title = el('h2', 'merchant-products__manual-title');
    title.id = `merchant-products-manual-${this.instanceId}`;
    const form = el('form', 'merchant-products__manual-form');
    form.noValidate = true;

    const code = createField({
      id: `merchant-products-code-${this.instanceId}`,
      name: 'barcode',
      type: 'text',
      label: '',
      hint: '',
      error: true,
      inputMode: 'numeric',
      autocomplete: 'off',
      enterKeyHint: 'search',
    });
    code.input.classList.add('merchant-products__code-input');
    code.error.classList.add('merchant-products__manual-error');
    this.manualCode = code.input;
    this.manualError = code.error;

    this.manualProblem = el('div', 'merchant-products__manual-problem');
    const submit = el(
      'button',
      'at-button at-button--primary at-button--block merchant-products__manual-submit',
    );
    submit.type = 'submit';
    const close = el(
      'button',
      'at-button at-button--secondary at-button--block merchant-products__manual-close',
    );
    close.type = 'button';
    form.append(code.field, this.manualProblem, submit, close);
    this.manualDialog.append(title, form);
    this.manualSheet.append(this.manualDialog);

    const copy = this.strings?.merchantProducts;
    title.textContent = copy?.manual.heading ?? '';
    const label = code.field.querySelector('label');
    if (label) label.textContent = copy?.manual.label ?? '';
    const hint = code.field.querySelector('.at-field__hint');
    if (hint) hint.textContent = copy?.manual.hint ?? '';
    submit.textContent = copy?.manual.submit ?? '';
    close.textContent = copy?.manual.close ?? '';

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submitManualCode();
    });
    close.addEventListener('click', () => this.closeSheet(this.manualSheet));
    this.prepareSheet(this.manualSheet, this.manualDialog, () => undefined);
  }

  private buildProductSheet(): void {
    this.productSheet = document.createElement('at-bottom-sheet') as AtBottomSheet;
    this.productSheet.className = 'merchant-products__sheet';
    this.productDialog = document.createElement('dialog');
    this.productDialog.className = 'merchant-products__sheet-dialog';
    this.productDialog.setAttribute('aria-labelledby', `merchant-products-sheet-${this.instanceId}`);

    this.sheetBarcode = el('p', 'merchant-products__barcode');
    const head = el('div', 'merchant-products__sheet-head');
    const barcodeBlock = el('div', 'merchant-products__barcode-block');
    barcodeBlock.append(el('span', 'merchant-products__barcode-label', ''), this.sheetBarcode);
    head.append(barcodeBlock);

    this.sheetTitle = el('h2', 'merchant-products__sheet-title');
    this.sheetTitle.id = `merchant-products-sheet-${this.instanceId}`;
    this.sheetBody = el('p', 'merchant-products__sheet-body');

    const form = el('form', 'merchant-products__sheet-form');
    form.noValidate = true;
    this.productForm = form;
    const name = createField({
      id: `merchant-products-name-${this.instanceId}`,
      name: 'name',
      type: 'text',
      label: '',
      error: true,
      autocomplete: 'off',
      autocapitalize: 'sentences',
      maxLength: 80,
    });
    name.input.classList.add('merchant-products__name');
    name.error.classList.add('merchant-products__name-error');
    const price = createField({
      id: `merchant-products-price-${this.instanceId}`,
      name: 'price',
      type: 'text',
      label: '',
      error: true,
      inputMode: 'decimal',
      autocomplete: 'off',
      enterKeyHint: 'done',
    });
    price.input.classList.add('merchant-products__price');
    price.error.classList.add('merchant-products__price-error');
    // The peso sign travels with the field, never inside the value: `priceCentavos` is what leaves.
    price.field.classList.add('merchant-products__price-field');
    const prefix = el('span', 'merchant-products__price-prefix', '$');
    price.field.insertBefore(prefix, price.input);
    this.nameInput = name.input;
    this.priceInput = price.input;
    this.nameError = name.error;
    this.priceError = price.error;

    this.sheetProblem = el('div', 'merchant-products__sheet-problem');
    this.submitButton = el(
      'button',
      'at-button at-button--primary at-button--block merchant-products__submit',
    );
    this.submitButton.type = 'submit';
    const cancel = el('button', 'at-button at-button--secondary at-button--block merchant-products__cancel');
    cancel.type = 'button';
    // The destructive action lives after Cancelar and only appears when editing an existing
    // product: a brand-new code has nothing to remove yet.
    this.removeButton = el(
      'button',
      'at-button at-button--danger at-button--block merchant-products__remove',
    );
    this.removeButton.type = 'button';
    this.removeButton.addEventListener('click', () => this.openRemoveSheet());
    form.append(name.field, price.field, this.sheetProblem, this.submitButton, cancel);
    this.productDialog.append(head, this.sheetTitle, this.sheetBody, form);
    this.productSheet.append(this.productDialog);

    const copy = this.strings?.merchantProducts;
    if (copy) {
      const barcodeLabel = this.productDialog.querySelector('.merchant-products__barcode-label');
      if (barcodeLabel) barcodeLabel.textContent = copy.sheet.barcode;
      const nameLabel = name.field.querySelector('label');
      if (nameLabel) nameLabel.textContent = copy.sheet.name;
      const nameHint = name.field.querySelector('.at-field__hint');
      if (nameHint) nameHint.textContent = copy.sheet.nameHint;
      const priceLabel = price.field.querySelector('label');
      if (priceLabel) priceLabel.textContent = copy.sheet.price;
      const priceHint = price.field.querySelector('.at-field__hint');
      if (priceHint) priceHint.textContent = copy.sheet.priceHint;
      cancel.textContent = copy.sheet.cancel;
      this.removeButton.textContent = copy.remove.action;
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void this.submitProduct();
    });
    cancel.addEventListener('click', () => this.closeSheet(this.productSheet));
    this.prepareSheet(this.productSheet, this.productDialog, () => this.syncCamera());
  }

  /**
   * The destructive confirmation (#386), built once: its title names the product, and the safe
   * action (Cancelar) takes focus so a blind tap never removes the product.
   */
  private buildRemoveSheet(): void {
    this.removeSheet = document.createElement('at-bottom-sheet') as AtBottomSheet;
    this.removeSheet.className = 'merchant-products__remove-sheet';
    this.removeDialog = document.createElement('dialog');
    // It borrows the edit sheet's layout so the confirmation reads like the rest of the screen.
    this.removeDialog.className = 'merchant-products__sheet-dialog merchant-products__remove-dialog';
    this.removeDialog.setAttribute('aria-labelledby', `merchant-products-remove-${this.instanceId}`);

    this.removeTitle = el('h2', 'merchant-products__sheet-title merchant-products__remove-title');
    this.removeTitle.id = `merchant-products-remove-${this.instanceId}`;
    this.removeBody = el('p', 'merchant-products__sheet-body merchant-products__remove-body');
    this.removeProblem = el('div', 'merchant-products__sheet-problem merchant-products__remove-problem');

    this.removeConfirm = el(
      'button',
      'at-button at-button--danger at-button--block merchant-products__confirm-remove',
    );
    this.removeConfirm.type = 'button';
    this.removeConfirm.dataset['action'] = 'confirm-remove';
    this.removeCancel = el(
      'button',
      'at-button at-button--secondary at-button--block merchant-products__cancel-remove',
    );
    this.removeCancel.type = 'button';

    const copy = this.strings?.merchantProducts;
    if (copy) {
      this.removeBody.textContent = copy.remove.body;
      this.removeConfirm.textContent = copy.remove.confirm;
      this.removeCancel.textContent = copy.remove.cancel;
    }

    this.removeConfirm.addEventListener('click', () => void this.removeProduct());
    this.removeCancel.addEventListener('click', () => this.closeSheet(this.removeSheet, false));
    const form = el('form', 'merchant-products__sheet-form');
    form.noValidate = true;
    form.addEventListener('submit', (event) => event.preventDefault());
    form.append(this.removeProblem, this.removeConfirm, this.removeCancel);
    this.removeDialog.append(this.removeTitle, this.removeBody, form);
    this.removeSheet.append(this.removeDialog);
    this.prepareSheet(
      this.removeSheet,
      this.removeDialog,
      () => {
        this.removing = null;
      },
      // Back to the edit sheet that opened the confirmation; never to the destructive action.
      () => this.restoreAfterRemove(),
    );
  }

  private get strings() {
    return this.context?.strings;
  }

  // ---------------------------------------------------------------- render

  private render(): void {
    this.renderBand();
    this.renderContent();
    this.renderActions();
  }

  private renderBand(): void {
    const context = this.context;
    const copy = context?.strings.merchantProducts;
    if (!context || !copy) return;
    const back = el('a', 'at-icon-button merchant-products__back');
    back.href = PATHS.merchantMetrics;
    back.setAttribute('aria-label', copy.back);
    back.append(icon('arrow-left'));
    const actions: HTMLElement[] = [back];
    actions.push(createMenuTrigger(context.strings, context.openMenu));
    const store = this.selected
      ? el('p', 'merchant-products__store', this.selected.name)
      : el('p', 'at-skeleton merchant-products__store');
    this.bandHost.replaceChildren(
      createBand({
        appName: context.strings.app.name,
        className: 'merchant-products__band',
        actions,
        aside: store,
        title: copy.heading,
        lede: copy.lede,
      }),
    );
    if (this.pendingHeadingFocus && this.state.kind !== 'loading') {
      this.pendingHeadingFocus = false;
      this.bandHost.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
    }
  }

  private renderContent(): void {
    const copy = this.strings?.merchantProducts;
    if (!copy) return;
    this.contentHost.replaceChildren();
    if (this.state.kind === 'noStore') {
      this.contentHost.append(this.noStoreBody(copy));
      return;
    }
    if (this.state.kind === 'noAccess') {
      this.contentHost.append(this.noAccessBody(copy));
      return;
    }
    // Loading and error are rendered before the "no store yet" guard: a failed store-list read
    // must still show its error and a retry, even though no store was selected yet.
    if (this.state.kind === 'loading') {
      this.contentHost.append(this.loadingBody(copy));
      return;
    }
    if (this.state.kind === 'error') {
      const error = el('div', 'merchant-products__error');
      error.append(
        this.errorPanel(this.state.error, {
          onRetry: () => {
            if (this.selected) void this.loadProducts();
            else void this.start();
          },
        }),
      );
      this.contentHost.append(error);
      return;
    }
    if (this.selected === null) return;
    const body = el('div', 'merchant-products__content');
    body.append(this.recentSection(copy));
    if (this.missingTax > 0) {
      body.append(el('p', 'merchant-products__missing-tax', copy.missingTax(this.missingTax)));
    }
    body.append(this.productsSection(copy));
    this.contentHost.append(body);
  }

  private renderActions(): void {
    const copy = this.strings?.merchantProducts;
    this.actionsHost.replaceChildren();
    this.actionsHost.hidden = this.selected === null || copy === undefined;
    if (!copy || this.selected === null) return;
    const scan = el('button', 'at-button at-button--primary at-button--block merchant-products__scan');
    scan.type = 'button';
    scan.append(icon('scan'), el('span', '', copy.scan));
    scan.addEventListener('click', () => this.openCamera());
    const manual = el('button', 'at-button at-button--secondary at-button--block merchant-products__manual');
    manual.type = 'button';
    manual.append(icon('keyboard'), el('span', '', copy.manual.open));
    manual.addEventListener('click', () => this.openManual());
    this.actionsHost.append(scan, manual);
  }

  private loadingBody(copy: Copy): HTMLElement {
    const wrapper = el('div', 'merchant-products__loading');
    const label = el('p', 'merchant-products__loading-label', copy.loading);
    label.setAttribute('role', 'status');
    const skeleton = el('div', 'at-surface merchant-products__skeleton');
    skeleton.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 4; i += 1) {
      skeleton.append(el('span', 'at-skeleton merchant-products__skeleton-line'));
    }
    wrapper.append(label, skeleton);
    return wrapper;
  }

  private noStoreBody(copy: Copy): HTMLElement {
    const wrapper = el('div', 'merchant-products__empty');
    const action = el('a', 'at-button at-button--primary at-button--block', copy.noStore.action);
    action.href = PATHS.merchantOnboarding;
    wrapper.append(
      createEmptyState({
        icon: 'store',
        title: copy.noStore.heading,
        body: copy.noStore.body,
        action,
      }),
    );
    return wrapper;
  }

  /** The store is not in the account (403/404): the way out is the store list, never a retry. */
  private noAccessBody(copy: Copy): HTMLElement {
    const wrapper = el('div', 'merchant-products__empty');
    const action = el('a', 'at-button at-button--primary at-button--block', copy.noAccess.action);
    action.href = PATHS.merchantMetrics;
    wrapper.append(
      createEmptyState({
        icon: 'store',
        title: copy.noAccess.heading,
        body: copy.noAccess.body,
        action,
      }),
    );
    return wrapper;
  }

  /** "Cargados hoy": what this visit saved, newest first, each row ready to reprice. */
  private recentSection(copy: Copy): HTMLElement {
    const section = el('section', 'merchant-products__recent');
    section.append(el('h2', 'merchant-products__section-title', copy.recent.heading));
    if (this.recent.length === 0) {
      section.append(el('p', 'merchant-products__recent-empty', copy.recent.empty));
      return section;
    }
    const list = el('ul', 'at-list merchant-products__recent-list');
    for (const product of this.recent) list.append(this.productRow(product, 'recent', copy));
    section.append(list);
    return section;
  }

  /** The full catalog with its client-side search. */
  private productsSection(copy: Copy): HTMLElement {
    const section = el('section', 'merchant-products__all');
    section.append(el('h2', 'merchant-products__section-title', copy.all.heading));

    const search = createField({
      id: `merchant-products-search-${this.instanceId}`,
      name: 'search',
      type: 'search',
      label: copy.search.label,
      className: 'merchant-products__search-field',
      autocomplete: 'off',
      enterKeyHint: 'search',
    });
    search.input.classList.add('merchant-products__search');
    search.input.placeholder = copy.search.placeholder;
    search.input.value = this.searchQuery;
    search.input.addEventListener('input', () => {
      this.searchQuery = search.input.value;
      this.renderProductsList(copy);
    });
    section.append(search.field, this.buildProductsList(copy));
    return section;
  }

  private buildProductsList(copy: Copy): HTMLElement {
    const host = el('div', 'merchant-products__list-host');
    this.fillProductsList(host, copy);
    return host;
  }

  private renderProductsList(copy: Copy): void {
    const host = this.contentHost.querySelector<HTMLElement>('.merchant-products__list-host');
    if (!host) return;
    this.fillProductsList(host, copy);
  }

  private fillProductsList(host: HTMLElement, copy: Copy): void {
    host.replaceChildren();
    const visible = filterProducts(this.products, this.searchQuery);
    if (this.products.length === 0) {
      host.append(el('p', 'merchant-products__list-empty', copy.all.empty));
      return;
    }
    if (visible.length === 0) {
      host.append(el('p', 'merchant-products__list-empty', copy.search.empty));
      return;
    }
    const list = el('ul', 'at-list merchant-products__list');
    for (const product of visible) list.append(this.productRow(product, 'list', copy));
    host.append(list);
  }

  /**
   * One catalog row. Unit products open the same edit sheet the scanner does; weighed products
   * have no barcode, so they are shown but not editable here (weighed produce is out of scope).
   */
  private productRow(product: MerchantProductDto, kind: 'recent' | 'list', copy: Copy): HTMLLIElement {
    const item = el('li', 'at-row merchant-products__row');
    const editable = product.barcode !== null;
    const row = document.createElement(editable ? 'button' : 'div') as HTMLButtonElement | HTMLDivElement;
    row.className =
      kind === 'recent'
        ? 'merchant-products__recent-row'
        : 'merchant-products__list-row merchant-products__list-open';
    if (row instanceof HTMLButtonElement) {
      row.type = 'button';
      row.addEventListener('click', () => {
        if (!product.barcode) return;
        this.openProductSheet(product, product.barcode);
      });
    }
    const lead = el('span', 'at-row__lead');
    lead.append(icon(product.pricing === 'weighted' ? 'scales' : 'basket'));
    const body = el('span', 'at-row__body');
    const price =
      product.pricing === 'weighted'
        ? `${priceLabel(product.priceCentavos)} ${copy.perKilo}`
        : priceLabel(product.priceCentavos);
    body.append(el('span', 'at-row__title', product.name), el('span', 'at-row__meta', price));
    const trail = el('span', 'at-row__trail');
    trail.append(icon(editable ? 'caret-right' : 'info'));
    row.append(lead, body, trail);
    item.append(row);
    // The accessible name repeats the visible name and price (WCAG 2.5.3); the recent row also
    // says what tapping does.
    row.setAttribute(
      'aria-label',
      kind === 'recent' ? `${product.name}, ${price}. ${copy.recent.edit}` : `${product.name}, ${price}`,
    );
    return item;
  }

  // ---------------------------------------------------------------- camera and codes

  private async openCamera(): Promise<void> {
    this.cameraMessage.hidden = true;
    this.cameraMessage.replaceChildren();
    this.openSheet(this.cameraSheet, this.cameraDialog.querySelector('.merchant-products__camera-close'));
    await this.startCamera();
  }

  private async startCamera(): Promise<void> {
    const context = this.context;
    if (!context || this.camera || this.cameraStarting) return;
    const generation = ++this.cameraGeneration;
    this.cameraStarting = true;
    this.setScanBusy(true);
    this.cameraStage.dataset['camera'] = 'starting';
    try {
      const result = await context.services.scanner.start(this.video, (code) => this.onFrame(code));
      // The sheet closed, the view unmounted or a newer start replaced this one while the camera
      // was opening: the resolved stream belongs to nobody and must be released.
      const stale = !this.isConnected || generation !== this.cameraGeneration || !this.cameraDialog.open;
      if (stale) {
        if (result.ok) result.value.stop();
        return;
      }
      if (!result.ok) {
        this.cameraStage.dataset['camera'] = 'error';
        this.showCameraProblem(result.error);
        return;
      }
      this.camera = result.value;
      this.cameraStage.dataset['camera'] = 'live';
      this.syncCamera();
    } finally {
      if (generation === this.cameraGeneration) {
        this.cameraStarting = false;
        this.setScanBusy(false);
      }
    }
  }

  /** One camera request at a time: the scan button says so and ignores taps while opening. */
  private setScanBusy(busy: boolean): void {
    const scan = this.actionsHost.querySelector<HTMLButtonElement>('.merchant-products__scan');
    if (!scan) return;
    scan.disabled = busy;
    if (busy) scan.setAttribute('aria-busy', 'true');
    else scan.removeAttribute('aria-busy');
  }

  private stopCamera(): void {
    // Invalidates any start still waiting: its resolved session is stopped, never adopted.
    this.cameraGeneration += 1;
    this.cameraStarting = false;
    this.camera?.stop();
    this.camera = null;
    this.lastFrameCode = null;
    this.setScanBusy(false);
  }

  /** Pauses decoding while the product sheet covers the camera, never closes the stream. */
  private syncCamera(): void {
    if (!this.camera) return;
    if (this.productDialog.open || document.visibilityState === 'hidden') this.camera.pause();
    else this.camera.resume();
  }

  private onFrame(code: string | null): void {
    if (code === null) {
      this.lastFrameCode = null;
      return;
    }
    if (this.productDialog.open) return;
    // The same code stays in front of the lens while the seller reads the sheet: one lookup.
    if (code === this.lastFrameCode) return;
    this.lastFrameCode = code;
    void this.readFromCamera(code);
  }

  private async openManual(): Promise<void> {
    this.manualError.textContent = '';
    this.manualProblem.replaceChildren();
    this.manualCode.value = '';
    this.openSheet(this.manualSheet, this.manualCode);
  }

  /** A manual code: validated locally first, so a typo never reaches the API. */
  private async submitManualCode(): Promise<void> {
    const copy = this.strings?.merchantProducts;
    if (!copy || !this.selected) return;
    const code = parseBarcodeInput(this.manualCode.value);
    if (code === null) {
      this.manualError.textContent = copy.invalidCode;
      this.manualCode.focus();
      return;
    }
    this.manualError.textContent = '';
    this.manualProblem.replaceChildren();
    const outcome = await this.lookup(code);
    if (!this.isConnected) return;
    switch (outcome.kind) {
      case 'found':
        this.closeSheet(this.manualSheet, false);
        this.openProductSheet(outcome.product, outcome.product.barcode ?? code);
        break;
      case 'not-found':
        this.closeSheet(this.manualSheet, false);
        this.openProductSheet(null, code);
        break;
      case 'invalid-code':
        this.manualError.textContent = copy.invalidCode;
        this.manualCode.focus();
        break;
      case 'failed':
        if (isAccessLost(outcome.failure)) this.showAccessLost('manual');
        else {
          this.manualProblem.replaceChildren(
            this.errorPanel(outcome.failure, { onRetry: () => void this.submitManualCode() }),
          );
        }
        break;
      case 'ignored':
        break;
    }
  }

  /** Looks the code up through the API and returns what happened; the caller renders it. */
  private async lookup(code: string): Promise<LookupOutcome> {
    const context = this.context;
    const service = this.service;
    const store = this.selected;
    if (!context || !service || !store) return { kind: 'ignored' };
    const result = await service.getByBarcode(store.id, code);
    if (!this.isConnected) return { kind: 'ignored' };
    switch (result.kind) {
      case 'found':
        return { kind: 'found', product: result.product };
      case 'not-found':
        return { kind: 'not-found' };
      case 'invalid-code':
        return { kind: 'invalid-code' };
      case 'session':
        void context.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
        return { kind: 'ignored' };
      case 'failed':
        return { kind: 'failed', failure: result.failure };
    }
  }

  /** A camera read: the outcome opens the sheet, or says the code is invalid and keeps scanning. */
  private async readFromCamera(code: string): Promise<void> {
    if (this.lookupBusy) return;
    this.lookupBusy = true;
    try {
      const outcome = await this.lookup(code);
      if (!this.isConnected) return;
      switch (outcome.kind) {
        case 'found':
          this.openProductSheet(outcome.product, outcome.product.barcode ?? code);
          break;
        case 'not-found':
          this.openProductSheet(null, code);
          break;
        case 'invalid-code':
          this.showInvalidCode('camera');
          break;
        case 'failed':
          this.cameraMessage.hidden = false;
          if (isAccessLost(outcome.failure)) this.showAccessLost('camera');
          else {
            this.cameraMessage.replaceChildren(
              this.errorPanel(outcome.failure, { onRetry: () => void this.readFromCamera(code) }),
            );
          }
          break;
        case 'ignored':
          break;
      }
    } finally {
      this.lookupBusy = false;
    }
  }

  /** A lookup on a store the account no longer owns: say it inline with a link to the stores. */
  private showAccessLost(source: CodeSource): void {
    const copy = this.strings?.merchantProducts;
    if (!copy) return;
    if (source === 'manual') {
      this.manualError.textContent = copy.noAccess.short;
      return;
    }
    this.cameraMessage.hidden = false;
    const message = el('p', 'merchant-products__camera-error', copy.noAccess.short);
    message.setAttribute('role', 'alert');
    const back = el('a', 'at-button at-button--primary at-button--block', copy.noAccess.action);
    back.href = PATHS.merchantMetrics;
    this.cameraMessage.replaceChildren(message, back);
    announce(this.announcerRegion, copy.noAccess.short);
  }

  private showInvalidCode(source: CodeSource): void {
    const copy = this.strings?.merchantProducts;
    if (!copy) return;
    if (source === 'camera') {
      this.cameraMessage.hidden = false;
      const message = el('p', 'merchant-products__camera-error', copy.invalidCode);
      message.setAttribute('role', 'alert');
      this.cameraMessage.replaceChildren(message);
      announce(this.announcerRegion, copy.invalidCode);
      return;
    }
    this.manualError.textContent = copy.invalidCode;
    this.manualCode.focus();
  }

  private showCameraProblem(failure: 'denied' | 'unsupported' | 'unavailable'): void {
    const copy = this.strings?.merchantProducts;
    if (!copy) return;
    this.cameraMessage.hidden = false;
    const message = el(
      'p',
      'merchant-products__camera-error',
      failure === 'denied' ? copy.camera.denied : copy.camera.unavailable,
    );
    message.setAttribute('role', 'alert');
    const actions = el('div', 'merchant-products__camera-actions');
    const manual = el('button', 'at-button at-button--primary at-button--block');
    manual.type = 'button';
    manual.append(icon('keyboard'), el('span', '', copy.manual.open));
    manual.addEventListener('click', () => {
      this.closeSheet(this.cameraSheet);
      this.openManual();
    });
    actions.append(manual);
    if (failure !== 'unsupported') {
      const retry = el('button', 'at-button at-button--secondary at-button--block', copy.camera.retry);
      retry.type = 'button';
      retry.addEventListener('click', () => {
        this.cameraMessage.hidden = true;
        void this.startCamera();
      });
      actions.append(retry);
    }
    this.cameraMessage.replaceChildren(message, actions);
  }

  // ---------------------------------------------------------------- product sheet

  private openProductSheet(product: MerchantProductDto | null, barcode: string): void {
    const copy = this.strings?.merchantProducts;
    if (!copy) return;
    // A read that worked clears the last "invalid code" / camera problem message.
    this.cameraMessage.hidden = true;
    this.cameraMessage.replaceChildren();
    this.editing = product;
    this.editingBarcode = barcode;
    this.nameInput.value = product?.name ?? '';
    this.priceInput.value = product ? formatPriceInput(product.priceCentavos) : '';
    this.nameError.textContent = '';
    this.priceError.textContent = '';
    this.sheetProblem.replaceChildren();
    this.nameInput.removeAttribute('aria-invalid');
    this.priceInput.removeAttribute('aria-invalid');
    this.sheetBarcode.textContent = barcode;
    this.sheetTitle.textContent = product ? copy.sheet.editHeading : copy.sheet.createHeading;
    this.sheetBody.textContent = product ? copy.sheet.editBody : copy.sheet.createBody;
    this.submitButton.textContent = product ? copy.sheet.saveEdit : copy.sheet.saveCreate;
    this.submitButton.disabled = false;
    this.submitButton.removeAttribute('aria-busy');
    // Removing only makes sense for a product that already exists in the store.
    if (product) this.productForm.append(this.removeButton);
    else this.removeButton.remove();
    const focus = firstEmptyField({ name: this.nameInput.value, price: this.priceInput.value });
    this.openSheet(this.productSheet, focus === 'price' ? this.priceInput : this.nameInput);
    // Nothing is read behind the open sheet, but the camera stays running underneath.
    this.syncCamera();
  }

  /** Opens the confirmation for the product the edit sheet is showing. */
  private openRemoveSheet(): void {
    const copy = this.strings?.merchantProducts;
    const product = this.editing;
    if (!copy || !product || this.busy) return;
    this.removing = product;
    this.removeTitle.textContent = copy.remove.title(product.name);
    this.removeProblem.replaceChildren();
    this.removeConfirm.disabled = false;
    this.removeConfirm.removeAttribute('aria-busy');
    this.removeConfirm.textContent = copy.remove.confirm;
    this.removeSheet.show();
    // The safe action takes focus: a destructive confirmation never lands on the destructive one.
    this.removeCancel.focus({ preventScroll: true });
  }

  /** Removes the product only after the confirmation: soft delete, then the list is re-read. */
  private async removeProduct(): Promise<void> {
    const context = this.context;
    const service = this.service;
    const copy = context?.strings.merchantProducts;
    const store = this.selected;
    const product = this.removing;
    const barcode = product?.barcode ?? null;
    if (!context || !service || !copy || !store || !product || barcode === null || this.busy) return;

    this.busy = true;
    this.removeProblem.replaceChildren();
    this.removeConfirm.disabled = true;
    this.removeConfirm.setAttribute('aria-busy', 'true');
    this.removeConfirm.textContent = copy.remove.removing;
    const result = await service.remove(store.id, barcode);
    this.busy = false;
    if (!this.isConnected) return;
    this.removeConfirm.disabled = false;
    this.removeConfirm.removeAttribute('aria-busy');
    this.removeConfirm.textContent = copy.remove.confirm;

    if (result.kind === 'removed') {
      // Both lists drop the row now; the API list confirms it and drops the missing-tax count.
      this.products = this.products.filter((candidate) => candidate.id !== product.id);
      this.recent = this.recent.filter((candidate) => candidate.id !== product.id);
      this.removing = null;
      this.closeSheet(this.removeSheet, false);
      this.closeSheet(this.productSheet, false);
      this.editing = null;
      this.editingBarcode = null;
      this.invoker = null;
      this.actionsHost.querySelector<HTMLElement>('.merchant-products__scan')?.focus({ preventScroll: true });
      this.syncCamera();
      // The toast region is a polite live region: the removal is announced to assistive tech.
      context.toast?.(copy.remove.removed(product.name));
      await this.loadProducts();
      return;
    }
    if (result.kind === 'session') {
      void context.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
      return;
    }
    // Network or server failure: the confirmation stays open and offers the retry. A store the
    // account no longer owns offers the store list instead of a blind retry.
    const accessLost = isAccessLost(result.failure);
    this.removeProblem.replaceChildren(
      this.errorPanel(result.failure, {
        onRetry: () => void this.removeProduct(),
        ...(accessLost
          ? {
              wording: { title: copy.noAccess.heading, body: copy.noAccess.body } as ErrorCopy,
              icon: 'store' as ErrorIcon,
              stores: true,
            }
          : { wording: copy.errors.remove as ErrorCopy }),
      }),
    );
  }

  /** Returns focus to the edit sheet after the confirmation closes, or to its invoker. */
  private restoreAfterRemove(): void {
    if (this.productDialog.open) {
      this.removeButton.focus({ preventScroll: true });
      return;
    }
    this.restoreFocus();
  }

  private async submitProduct(): Promise<void> {
    const context = this.context;
    const service = this.service;
    const copy = context?.strings.merchantProducts;
    const store = this.selected;
    const barcode = this.editingBarcode;
    if (!context || !service || !copy || !store || !barcode || this.busy) return;

    this.nameError.textContent = '';
    this.priceError.textContent = '';
    this.nameInput.removeAttribute('aria-invalid');
    this.priceInput.removeAttribute('aria-invalid');
    this.sheetProblem.replaceChildren();

    const name = this.nameInput.value.trim();
    if (name.length === 0) {
      this.nameError.textContent = copy.validation.name;
      this.nameInput.setAttribute('aria-invalid', 'true');
      this.nameInput.focus();
      return;
    }
    if (name.length > 80) {
      this.nameError.textContent = copy.validation.nameLong;
      this.nameInput.setAttribute('aria-invalid', 'true');
      this.nameInput.focus();
      return;
    }
    const price = parsePriceInput(this.priceInput.value);
    if (!price.ok) {
      this.priceError.textContent = priceMessage(copy, price.reason);
      this.priceInput.setAttribute('aria-invalid', 'true');
      this.priceInput.focus();
      return;
    }

    this.busy = true;
    this.submitButton.disabled = true;
    this.submitButton.setAttribute('aria-busy', 'true');
    this.submitButton.textContent = copy.sheet.saving;
    const result = await service.save(store.id, barcode, name, price);
    this.busy = false;
    if (!this.isConnected) return;
    this.submitButton.disabled = false;
    this.submitButton.removeAttribute('aria-busy');
    this.submitButton.textContent = this.editing ? copy.sheet.saveEdit : copy.sheet.saveCreate;

    if (result.kind === 'saved') {
      this.applySaved(result.product);
      this.closeSheet(this.productSheet);
      this.syncCamera();
      // The toast region is a polite live region: the confirmation is announced to assistive tech.
      context.toast?.(copy.saved(result.product.name, priceLabel(result.product.priceCentavos)));
      return;
    }
    if (result.kind === 'session') {
      void context.navigate(`${PATHS.merchantAuth}?motivo=sesion`, { replace: true });
      return;
    }
    // Network or server failure: the form keeps everything typed and offers the retry. A store
    // the account no longer owns says so, and offers the store list instead of a retry.
    const accessLost = isAccessLost(result.failure);
    this.sheetProblem.replaceChildren(
      this.errorPanel(result.failure, {
        onRetry: () => void this.submitProduct(),
        ...(accessLost
          ? {
              wording: { title: copy.noAccess.heading, body: copy.noAccess.body } as ErrorCopy,
              icon: 'store' as ErrorIcon,
              stores: true,
            }
          : { wording: copy.errors.save as ErrorCopy }),
      }),
    );
  }

  /** Puts the saved product in both lists, so the screen matches the API without a second read. */
  private applySaved(product: MerchantProductDto): void {
    const exists = this.products.some((candidate) => candidate.id === product.id);
    this.products = (
      exists
        ? this.products.map((candidate) => (candidate.id === product.id ? product : candidate))
        : [...this.products, product]
    )
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name));
    this.recent = rememberSaved(this.recent, product);
    this.missingTax = this.products.filter((candidate) => candidate.tax === null).length;
    this.renderContent();
  }

  // ---------------------------------------------------------------- sheets and focus

  /** Opens a sheet with `focusTarget` focused, remembering where focus should return. */
  private openSheet(sheet: AtBottomSheet, focusTarget?: HTMLElement | null): void {
    const scan = this.actionsHost.querySelector<HTMLElement>('.merchant-products__scan');
    this.invoker = scan ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    sheet.show();
    // `autofocus` is the declarative hint; this makes the same field win in engines that ignore it.
    focusTarget?.focus({ preventScroll: true });
  }

  /** Closes a sheet; `restore` moves focus back unless another sheet stays open (camera → product). */
  private closeSheet(sheet: AtBottomSheet, restore = true): void {
    sheet.close();
    if (restore) this.restoreFocus();
  }

  private restoreFocus(): void {
    const invoker = this.invoker;
    this.invoker = null;
    if (invoker?.isConnected) invoker.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- errors

  /**
   * One error through the shared primitive (ADR-0015). The wording depends on what failed: a
   * failed load, a failed save (the form is still filled) or a store the account no longer owns
   * (the way out is the store list, never a blind retry).
   */
  private errorPanel(
    error: AppError,
    options: {
      readonly onRetry?: () => void;
      /** Wording override: a save failure is not a load failure. */
      readonly wording?: ErrorCopy;
      readonly icon?: ErrorIcon;
      /** Access lost: the action goes back to the store list instead of retrying. */
      readonly stores?: boolean;
    } = {},
  ): AtErrorState {
    const context = this.context;
    const copy = context?.strings.merchantProducts;
    if (!context || !copy) return el('div') as unknown as AtErrorState;
    const offline = error.kind === 'offline';
    const stores = options.stores === true;
    const wording = options.wording ?? (offline ? copy.errors.offline : copy.errors.unavailable);
    const icon = options.icon ?? (offline ? 'offline' : 'warning');
    const actions: ErrorAction[] = stores
      ? [
          {
            label: copy.noAccess.action,
            recovery: { kind: 'navigate', path: PATHS.merchantMetrics },
            primary: true,
          },
        ]
      : [{ label: copy.retry, recovery: { kind: 'retry' }, primary: true }];
    const presentation = presentError(error, {
      strings: context.strings,
      route: typeof location === 'undefined' ? PATHS.merchantProductsHome : location.pathname,
      at: new Date(),
      online: context.services.connectivity.online,
      userAgent: navigator.userAgent,
      copy: wording,
      icon,
      actions,
    });
    const panel = renderErrorState(
      presentation,
      {
        ...(options.onRetry ? { onRetry: options.onRetry } : {}),
        onNavigate: (path) => void context.navigate(path),
      },
      { headingLevel: 3, retryOnOnline: offline && !stores, showSupport: !offline && !stores },
    );
    panel.classList.add('merchant-products__error-panel');
    return panel;
  }
}

/** The store is not in the account any more: retrying would fail the same way. */
function isAccessLost(error: AppError): boolean {
  return error.code === 'forbidden' || error.code === 'store-not-found';
}

/** The inline price message for each way a typed price is unusable. */
function priceMessage(copy: Copy, reason: 'empty' | 'invalid' | 'zero' | 'too-high'): string {
  switch (reason) {
    case 'empty':
      return copy.validation.priceEmpty;
    case 'invalid':
      return copy.validation.priceInvalid;
    case 'zero':
      return copy.validation.priceZero;
    case 'too-high':
      return copy.validation.priceTooHigh;
  }
}
