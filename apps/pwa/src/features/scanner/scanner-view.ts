import type { CartDto, CartLineDto } from '@al-tiro/contracts';
import {
  apiError,
  cameraError,
  presentError,
  renderErrorState,
  type AppError,
  type ErrorAction,
  type ErrorCopy,
  type ErrorIcon,
  type ErrorTone,
} from '../../app/errors';
import type { FeatureView, ViewContext } from '../../app/feature';
import { createMenuTrigger } from '../../app/app-menu';
import { PATHS } from '../../app/paths';
import type { ScannerSession } from '../../services/scanner/barcode-scanner';
import { formatMoney, type AtBottomSheet, type AtErrorState, el, icon, announce, announcer } from '../../ui';
import { feedback } from './scanner-feedback';
import type { CameraState, ScanResult, UndoToken } from './scanner-state';
import { ScannerService } from './scanner.service';

type Copy = ViewContext['strings']['scanner'];

/** How long the "added" card stays, with its undo button. */
const CARD_MS = 6_000;

/** How long the layout is left alone after the phone turns, before reading frames again. */
const ORIENTATION_SETTLE_MS = 300;

function iconButton(name: string, label: string, className: string): HTMLButtonElement {
  const button = el('button', className);
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.append(icon(name));
  return button;
}

/**
 * Screen 2 — scanner (`/escanear`). The camera fills the screen; a product read is added at
 * once with a short card to undo it; the dock keeps the running total and the way to the cart.
 * Typing the code is always one tap away, and the only way when there is no camera.
 */
export class ScannerView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: ScannerService | null = null;
  private camera: ScannerSession | null = null;
  private cameraState: CameraState = 'starting';
  private torchOn = false;
  private cardTimer: ReturnType<typeof setTimeout> | undefined;
  private orientationTimer: ReturnType<typeof setTimeout> | undefined;
  /** The window lost focus: another app or an overlay is in front. */
  private unfocused = false;
  /** The phone is turning; frames read mid-rotation are stale and the layout is moving. */
  private orientationSettling = false;
  private cleanups: (() => void)[] = [];

  // Parts updated in place (the video must never be re-created while scanning).
  private video!: HTMLVideoElement;
  private stage!: HTMLElement;
  private cameraMessage!: HTMLElement;
  private torchButton!: HTMLButtonElement;
  private card!: HTMLElement;
  private announcer!: HTMLElement;
  private count!: HTMLElement;
  private total!: HTMLElement;
  private manualSheet!: AtBottomSheet;
  private problemSheet!: AtBottomSheet;
  private produceSheet!: AtBottomSheet;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('scanner');
    this.service = new ScannerService(context.services);
    const copy = context.strings.scanner;

    if (!this.service.session()) {
      this.renderNoSession(copy);
      return;
    }

    this.renderScreen(copy);
    this.updateDock(this.service.cart());
    // The store QR drops the buyer straight into scan mode (#341): say which store they are in,
    // through the existing live region, so the jump is not disorienting.
    const session = this.service.session();
    if (session) announce(this.announcer, copy.arrived(session.store.name));

    // Hidden tab: close the camera (privacy, battery) and reopen it on return. Everything else
    // that makes a read useless — lost focus, a sheet on top, the phone turning — only pauses
    // decoding so the stream is not renegotiated (#257).
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        this.stopCamera();
        return;
      }
      if (!this.camera) void this.startCamera();
      else this.syncDecoding();
    };
    const onBlur = () => {
      this.unfocused = true;
      this.syncDecoding();
    };
    const onFocus = () => {
      this.unfocused = false;
      this.syncDecoding();
    };
    const orientation = globalThis.screen?.orientation;
    const onOrientation = () => this.settleAfterOrientation();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    if (orientation) orientation.addEventListener('change', onOrientation);
    else window.addEventListener('orientationchange', onOrientation);
    this.cleanups.push(
      () => document.removeEventListener('visibilitychange', onVisibility),
      () => window.removeEventListener('blur', onBlur),
      () => window.removeEventListener('focus', onFocus),
      () => {
        if (orientation) orientation.removeEventListener('change', onOrientation);
        else window.removeEventListener('orientationchange', onOrientation);
      },
      context.services.bus.on('cart-changed', ({ cart }) => this.updateDock(cart)),
      // A queued scan found the visit gone (#195): stop scanning and offer the way back in.
      context.services.bus.on('session-ended', () => {
        this.stopCamera();
        if (this.problemSheet) this.showProblem(copy, apiError('session-expired'));
      }),
    );
    void this.startCamera();
  }

  disconnectedCallback(): void {
    this.stopCamera();
    clearTimeout(this.cardTimer);
    clearTimeout(this.orientationTimer);
    for (const cleanup of this.cleanups.splice(0)) cleanup();
  }

  // ---------------------------------------------------------------- camera

  private async startCamera(): Promise<void> {
    if (!this.context || this.camera) return;
    this.setCameraState('starting');
    const result = await this.context.services.scanner.start(this.video, (code) => this.onFrame(code));
    if (!this.isConnected) {
      if (result.ok) result.value.stop();
      return;
    }
    if (!result.ok) {
      this.setCameraState(result.error);
      return;
    }
    this.camera = result.value;
    this.torchButton.hidden = result.value.torch === null;
    this.setCameraState('live');
    this.syncDecoding();
  }

  private stopCamera(): void {
    this.camera?.stop();
    this.camera = null;
    this.torchOn = false;
    this.torchButton?.setAttribute('aria-pressed', 'false');
  }

  /**
   * A read is useful only while the screen is visible, focused, uncovered and still. This is the
   * one place that decides it, so every way of covering the screen gets the same answer.
   */
  private decodingShouldPause(): boolean {
    return (
      this.unfocused ||
      this.orientationSettling ||
      document.visibilityState === 'hidden' ||
      this.querySelector('dialog[open]') !== null
    );
  }

  /** Parks or resumes the camera's decode loop; the stream and the visit stay untouched. */
  private syncDecoding(): void {
    if (!this.camera) return;
    if (this.decodingShouldPause()) this.camera.pause();
    else this.camera.resume();
  }

  /** Pauses while the phone rotates, then reads again once the layout has settled. */
  private settleAfterOrientation(): void {
    this.orientationSettling = true;
    this.syncDecoding();
    clearTimeout(this.orientationTimer);
    this.orientationTimer = setTimeout(() => {
      this.orientationSettling = false;
      this.syncDecoding();
    }, ORIENTATION_SETTLE_MS);
  }

  private setCameraState(state: CameraState): void {
    this.cameraState = state;
    this.stage.dataset['camera'] = state;
    const copy = this.context?.strings.scanner;
    if (!copy) return;
    const active = state === 'denied' || state === 'unsupported' || state === 'unavailable';
    this.cameraMessage.hidden = !active;
    if (!active) return;

    // The camera problem is an announced state of its own (role=alert), not a silent overlay.
    const detail = copy.camera[state];
    const panel = this.errorPanel(cameraError(state), detail, 'camera-off', 'warning', [], false);
    const actions = el('div', 'at-error__actions');
    const type = el('button', 'at-button at-button--primary at-button--block');
    type.type = 'button';
    type.append(icon('keyboard'), el('span', '', copy.manual.open));
    type.addEventListener('click', () => this.openManual());
    actions.append(type);
    if (state === 'unavailable') {
      const retry = el(
        'button',
        'at-button at-button--secondary at-button--block',
        copy.camera.unavailable.retry,
      );
      retry.type = 'button';
      retry.addEventListener('click', () => void this.startCamera());
      actions.append(retry);
    }
    panel.append(actions);
    this.cameraMessage.replaceChildren(panel);
  }

  private async toggleTorch(): Promise<void> {
    const torch = this.camera?.torch;
    if (!torch) return;
    this.torchOn = await torch.set(!this.torchOn);
    this.torchButton.setAttribute('aria-pressed', String(this.torchOn));
  }

  // ---------------------------------------------------------------- scanning

  /** Every camera frame, including the ones with no barcode. */
  private onFrame(code: string | null): void {
    this.service?.observe(code);
    if (code) void this.onCode(code, 'camera');
  }

  private async onCode(code: string, source: 'camera' | 'manual'): Promise<ScanResult> {
    if (!this.service || !this.context) return { kind: 'ignored' };
    // Nothing is read behind an open sheet.
    if (source === 'camera' && this.querySelector('dialog[open]')) return { kind: 'ignored' };
    const result = await this.service.add(code, source);
    if (!this.isConnected) return result;
    const copy = this.context.strings.scanner;

    switch (result.kind) {
      case 'added':
        feedback('success');
        this.showAdded(copy, result.line, result.undo);
        this.confirmAdded();
        this.updateDock(result.cart);
        break;
      case 'queued':
        feedback('success');
        this.showQueued(copy, result.pending);
        break;
      case 'problem':
        // A typed code that is not valid is answered inside the form instead.
        if (!(source === 'manual' && result.error.kind === 'invalid-input')) {
          feedback('error');
          this.showProblem(copy, result.error);
        }
        break;
      case 'ignored':
        break;
    }
    return result;
  }

  /** Restarts the ring flash on the card, the visual twin of the vibration. */
  private confirmAdded(): void {
    this.card.removeAttribute('data-confirmed');
    // Reading the layout restarts the animation when two scans arrive back to back.
    void this.card.offsetWidth;
    this.card.setAttribute('data-confirmed', 'true');
    this.card.addEventListener('animationend', () => this.card.removeAttribute('data-confirmed'), {
      once: true,
    });
  }

  private showAdded(copy: Copy, line: CartLineDto, undo: UndoToken): void {
    const price = formatMoney(line.kind === 'unit' ? line.unitPriceCentavos : line.totalCentavos);
    const undoButton = el('button', 'at-button at-button--ghost scanner__undo');
    undoButton.type = 'button';
    undoButton.append(icon('undo'), el('span', '', copy.added.undo));
    undoButton.addEventListener('click', () => void this.undo(undo));
    this.showCard(
      line.kind === 'weighed' ? 'scales' : 'basket',
      line.name,
      line.kind === 'unit' && line.quantity > 1 ? `${price} · ×${line.quantity}` : price,
      copy.added.announce(line.name, price),
      undoButton,
    );
  }

  private showQueued(copy: Copy, pending: number): void {
    this.showCard(
      'cloud',
      copy.queued.title,
      copy.queued.body(pending),
      `${copy.queued.title}. ${copy.queued.body(pending)}`,
    );
  }

  /** The card above the dock, with an optional action (undo). Its text is also announced. */
  private showCard(
    iconName: string,
    title: string,
    meta: string,
    announcement: string,
    action?: HTMLElement,
  ): void {
    clearTimeout(this.cardTimer);
    const row = el('div', 'at-row scanner__card-row');
    const lead = el('span', 'at-row__lead');
    lead.append(icon(iconName));
    const body = el('span', 'at-row__body');
    body.append(el('span', 'at-row__title', title), el('span', 'at-row__meta', meta));
    row.append(lead, body);
    if (action) {
      const trail = el('span', 'at-row__trail');
      trail.append(action);
      row.append(trail);
    }
    this.card.replaceChildren(row);
    this.card.hidden = false;
    announce(this.announcer, announcement);
    this.card.dataset['state'] = 'shown';
    this.cardTimer = setTimeout(() => this.hideCard(), CARD_MS);
  }

  private hideCard(): void {
    clearTimeout(this.cardTimer);
    this.card.hidden = true;
    this.card.replaceChildren();
    delete this.card.dataset['state'];
  }

  private async undo(token: UndoToken): Promise<void> {
    const copy = this.context?.strings.scanner;
    if (!copy) return;
    const result = await this.service?.undo(token);
    if (!result) return;
    if (!result.ok) {
      // The item could not be removed: say why instead of leaving the tap silent (#306).
      this.showProblem(copy, result.error, 'undo');
      return;
    }
    if (!this.isConnected) return;
    this.updateDock(result.value);
    this.showCard('undo', copy.added.undone(token.name), '', copy.added.undone(token.name));
  }

  /**
   * The sheet that explains a refused action and offers the way out. `'undo'` swaps the copy and
   * the action: an item that could not be removed is still in the cart, so the way out is the cart.
   */
  private showProblem(copy: Copy, error: AppError, cause: 'scan' | 'undo' = 'scan'): void {
    const view =
      cause === 'undo'
        ? { copy: copy.problems.undo, icon: 'info' as const, tone: 'warning' as const, support: false }
        : this.problemView(copy, error);
    const panel = this.errorPanel(error, view.copy, view.icon, view.tone, [], view.support);
    const dialog = this.problemSheet.querySelector('dialog') as HTMLDialogElement;
    dialog.replaceChildren(panel);
    // The dialog is labelled by the shared state's heading, which exists once it is connected.
    const heading = panel.querySelector<HTMLElement>('.at-error__heading');
    if (heading) {
      heading.id = 'scanner-problem-title';
      dialog.setAttribute('aria-labelledby', heading.id);
    }
    // A failed undo points to the cart, where the line can be removed (#306); a paid visit still
    // gets its receipt and new-purchase actions (#292).
    const problemActions =
      cause === 'undo' && error.kind !== 'visit-paid'
        ? [this.cartAction(copy)]
        : this.problemActions(copy, error);
    if (problemActions.length > 0) {
      const actions = el('div', 'at-error__actions');
      actions.append(...problemActions);
      panel.extra.prepend(actions);
    }
    this.problemSheet.show();
    // The refused tap gets an explicit announcement: the shopper initiated it and must hear that
    // it did not happen. Scan refusals are announced by the dialog's role="alert" state.
    if (cause === 'undo') announce(this.announcer, `${view.copy.title}. ${view.copy.body}`);
    this.syncDecoding();
  }

  /** The way out of a failed undo: the line is still in the cart. */
  private cartAction(copy: Copy): HTMLElement {
    const link = el('a', 'at-button at-button--primary at-button--block', copy.problems.undo.action);
    link.href = PATHS.cart;
    return link;
  }

  /** Which copy, icon and support the refusal deserves: the code decides, never the screen. */
  private problemView(
    copy: Copy,
    error: AppError,
  ): { copy: ErrorCopy; icon: ErrorIcon; tone: ErrorTone | undefined; support: boolean } {
    switch (error.kind) {
      case 'not-found':
        return { copy: copy.problems.notFound, icon: 'info', tone: 'warning', support: false };
      case 'invalid-input':
        return { copy: copy.problems.invalid, icon: 'qr-code', tone: 'warning', support: false };
      case 'expired-visit':
        return { copy: copy.problems.expired, icon: 'clock', tone: 'warning', support: false };
      case 'visit-paid':
        return { copy: copy.problems.paid, icon: 'receipt', tone: 'info', support: false };
      case 'conflict':
        return { copy: copy.problems.locked, icon: 'info', tone: 'warning', support: false };
      default:
        // A server failure is worth a reference the shopper can show staff.
        return { copy: copy.problems.unavailable, icon: 'warning', tone: undefined, support: true };
    }
  }

  /** The way out of a refused scan: the store door, the payment, manual entry or keep scanning. */
  private problemActions(copy: Copy, error: AppError): readonly HTMLElement[] {
    // A paid visit is not a dead end: the receipt leaves the store, a new purchase continues (#292).
    if (error.kind === 'visit-paid') {
      const receipt = el('a', 'at-button at-button--primary at-button--block', copy.problems.paid.action);
      receipt.href = PATHS.receipt;
      const startOver = el(
        'a',
        'at-button at-button--secondary at-button--block',
        copy.problems.paid.startOver,
      );
      const code = this.service?.entryCode();
      startOver.href = code ? PATHS.storeEntry(code) : PATHS.home;
      return [receipt, startOver];
    }
    if (error.kind === 'expired-visit') {
      const link = el('a', 'at-button at-button--primary at-button--block', copy.problems.expired.action);
      const code = this.service?.entryCode();
      link.href = code ? PATHS.storeEntry(code) : PATHS.home;
      return [link];
    }
    if (error.kind === 'conflict') {
      const link = el('a', 'at-button at-button--primary at-button--block', copy.problems.locked.action);
      link.href = PATHS.checkout;
      return [link];
    }
    if (error.kind === 'invalid-input') {
      const button = el(
        'button',
        'at-button at-button--primary at-button--block',
        copy.problems.invalid.action,
      );
      button.type = 'button';
      button.addEventListener('click', () => {
        this.problemSheet.close();
        this.openManual();
      });
      return [button];
    }
    if (error.kind === 'not-found' || error.kind === 'unavailable' || error.kind === 'bug') {
      const form = el('form');
      form.method = 'dialog';
      const button = el(
        'button',
        'at-button at-button--primary at-button--block',
        copy.problems.notFound.action,
      );
      button.textContent =
        error.kind === 'not-found' ? copy.problems.notFound.action : copy.problems.unavailable.action;
      form.append(button);
      return [form];
    }
    return [];
  }

  /** One error through the shared primitive: tone, icon, reference and copy-details (ADR-0015). */
  private errorPanel(
    error: AppError,
    errorCopy: ErrorCopy,
    iconName: ErrorIcon,
    tone: ErrorTone | undefined,
    actions: readonly ErrorAction[],
    support: boolean,
    headingLevel: 1 | 2 = 2,
  ): AtErrorState {
    const strings = this.context?.strings;
    if (!strings) return el('div') as unknown as AtErrorState;
    const presentation = presentError(error, {
      strings,
      route: typeof location === 'undefined' ? PATHS.scanner : location.pathname,
      at: new Date(),
      online: this.context?.services.connectivity.online ?? true,
      userAgent: navigator.userAgent,
      copy: errorCopy,
      icon: iconName,
      ...(tone === undefined ? {} : { tone }),
      actions,
    });
    return renderErrorState(
      presentation,
      {
        onRetry: () => void this.startCamera(),
        onNavigate: (path) => void this.context?.navigate(path),
      },
      { headingLevel, retryOnOnline: error.kind === 'offline', showSupport: support },
    );
  }

  // ---------------------------------------------------------------- manual entry

  private openManual(): void {
    const input = this.manualSheet.querySelector('input');
    const error = this.manualSheet.querySelector<HTMLElement>('.scanner__field-error');
    if (input) {
      input.value = '';
      input.removeAttribute('aria-invalid');
    }
    if (error) error.textContent = '';
    this.manualSheet.show();
    this.syncDecoding();
    input?.focus();
  }

  private manualForm(copy: Copy): HTMLFormElement {
    const form = el('form', 'scanner__manual');
    form.noValidate = true; // our own messages, announced, in Spanish
    const title = el('h2', '', copy.manual.title);
    title.id = 'scanner-manual-title';

    const field = el('div', 'scanner__field');
    const label = el('label', 'scanner__label', copy.manual.label);
    label.htmlFor = 'scanner-manual-code';
    const input = el('input', 'scanner__input');
    Object.assign(input, {
      id: 'scanner-manual-code',
      name: 'code',
      type: 'text',
      inputMode: 'numeric',
      autocomplete: 'off',
      enterKeyHint: 'done',
      required: true,
      maxLength: 13,
      pattern: '\\d{8,13}',
      spellcheck: false,
    });
    const help = el('p', 'scanner__help', copy.manual.help);
    help.id = 'scanner-manual-help';
    const error = el('p', 'scanner__field-error');
    error.id = 'scanner-manual-error';
    error.setAttribute('aria-live', 'polite');
    input.setAttribute('aria-describedby', `${help.id} ${error.id}`);
    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D/g, '');
      input.removeAttribute('aria-invalid');
      error.textContent = '';
    });
    field.append(label, input, help, error);

    const submit = el('button', 'at-button at-button--primary at-button--block', copy.manual.submit);
    submit.type = 'submit';

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const code = input.value.trim();
      if (!/^\d{8,13}$/.test(code)) {
        input.setAttribute('aria-invalid', 'true');
        error.textContent = copy.manual.tooShort;
        input.focus();
        return;
      }
      submit.setAttribute('aria-busy', 'true');
      const result = await this.onCode(code, 'manual');
      submit.removeAttribute('aria-busy');
      if (result.kind === 'problem' && result.error.kind === 'invalid-input') {
        input.setAttribute('aria-invalid', 'true');
        error.textContent = copy.manual.invalid;
        input.focus();
        return;
      }
      if (result.kind === 'added' || result.kind === 'queued') this.manualSheet.close();
      else if (result.kind === 'problem') this.manualSheet.close();
    });

    form.append(title, field, submit);
    return form;
  }

  // ---------------------------------------------------------------- layout

  private updateDock(cart: CartDto | null): void {
    const copy = this.context?.strings.scanner;
    if (!copy || !this.count) return;
    const items = cart?.itemCount ?? 0;
    this.count.textContent = copy.dock.items(items);
    this.total.setAttribute('centavos', String(cart?.totalCentavos ?? 0));
  }

  private sheet(labelledBy: string, ...content: HTMLElement[]): AtBottomSheet {
    const sheet = el('at-bottom-sheet') as AtBottomSheet;
    const dialog = el('dialog');
    dialog.setAttribute('aria-labelledby', labelledBy);
    dialog.append(...content);
    sheet.append(dialog);
    return sheet;
  }

  private renderScreen(copy: Copy): void {
    const session = this.service?.session();

    // Camera stage: video, viewfinder and the no-camera message.
    this.stage = el('div', 'scanner__stage');
    this.video = el('video', 'scanner__video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.setAttribute('playsinline', '');
    this.video.setAttribute('aria-hidden', 'true');
    const frame = el('div', 'scanner__frame');
    frame.setAttribute('aria-hidden', 'true');
    frame.append(el('span', 'scanner__laser'));
    this.cameraMessage = el('div', 'scanner__camera-message');
    this.cameraMessage.hidden = true;
    this.stage.append(this.video, frame, this.cameraMessage);

    // Top: store and torch.
    const top = el('header', 'scanner__top');
    const chip = el('span', 'at-chip scanner__chip');
    chip.append(icon('store'), session?.store.name ?? '');
    this.torchButton = iconButton('flashlight', copy.torch, 'at-icon-button scanner__torch');
    this.torchButton.setAttribute('aria-pressed', 'false');
    this.torchButton.hidden = true;
    this.torchButton.addEventListener('click', () => void this.toggleTorch());
    const actions = el('div', 'scanner__actions');
    actions.append(this.torchButton);
    if (this.context) {
      const menu = createMenuTrigger(this.context.strings, this.context.openMenu);
      menu.classList.add('scanner__menu');
      actions.append(menu);
    }
    top.append(chip, actions);

    const heading = el('div', 'scanner__heading');
    const h1 = el('h1', '', copy.heading);
    h1.tabIndex = -1;
    heading.append(h1, el('p', 'scanner__hint', copy.hint));

    // Bottom: feedback card, produce help and the dock.
    const bottom = el('div', 'scanner__bottom');
    this.card = el('div', 'at-surface scanner__card');
    this.card.hidden = true;
    this.announcer = announcer();
    const produce = el('button', 'scanner__produce');
    produce.type = 'button';
    produce.append(icon('produce'), el('span', '', copy.produce));
    produce.addEventListener('click', () => {
      this.produceSheet.show();
      this.syncDecoding();
    });

    const dock = el('nav', 'at-dock scanner__dock');
    dock.setAttribute('aria-label', copy.dock.cart);
    const manual = iconButton('keyboard', copy.manual.open, 'scanner__manual-button');
    manual.addEventListener('click', () => this.openManual());
    const summary = el('span', 'at-dock__summary');
    this.count = el('span', 'at-dock__count');
    this.total = el('at-price');
    summary.append(this.count, this.total);
    const cartLink = el('a', 'at-button at-button--ink');
    cartLink.href = PATHS.cart;
    cartLink.append(el('span', '', copy.dock.cart), icon('arrow-right'));
    dock.append(manual, summary, cartLink);
    bottom.append(this.announcer, this.card, produce, dock);

    // Sheets.
    this.manualSheet = this.sheet('scanner-manual-title', this.manualForm(copy));
    this.problemSheet = this.sheet('scanner-problem-title');
    const produceTitle = el('h2', '', copy.produceSheet.title);
    produceTitle.id = 'scanner-produce-title';
    const produceForm = el('form');
    produceForm.method = 'dialog';
    produceForm.append(
      el('button', 'at-button at-button--primary at-button--block', copy.produceSheet.action),
    );
    this.produceSheet = this.sheet(
      'scanner-produce-title',
      produceTitle,
      el('p', 'at-muted scanner__sheet-text', copy.produceSheet.body),
      produceForm,
    );

    // A sheet on top of the camera is a covered screen: pause reading while it is open. The
    // `close` event is the one every browser fires, including when the form closes the sheet.
    for (const sheet of [this.manualSheet, this.problemSheet, this.produceSheet]) {
      sheet.querySelector('dialog')?.addEventListener('close', () => this.syncDecoding());
    }

    this.replaceChildren(
      this.stage,
      top,
      heading,
      bottom,
      this.manualSheet,
      this.problemSheet,
      this.produceSheet,
    );
    this.setCameraState(this.cameraState);
  }

  private renderNoSession(copy: Copy): void {
    const body = el('section', 'at-empty scanner__no-session');
    const badge = el('span', 'at-empty__icon');
    badge.append(icon('qr-code'));
    const h1 = el('h1', '', copy.noSession.title);
    h1.tabIndex = -1;
    const home = el('a', 'at-button at-button--secondary', copy.noSession.action);
    home.href = PATHS.home;
    body.append(badge, h1, el('p', 'at-empty__body', copy.noSession.body), home);
    this.classList.add('scanner--empty');
    this.replaceChildren(body);
  }
}
