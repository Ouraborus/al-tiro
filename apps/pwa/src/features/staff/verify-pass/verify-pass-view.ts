import {
  appError,
  cameraError,
  presentError,
  renderErrorState,
  type AppError,
  type ErrorAction,
  type ErrorCopy,
  type ErrorIcon,
  type ErrorTone,
} from '../../../app/errors';
import type { FeatureView, ViewContext } from '../../../app/feature';
import { createMenuTrigger } from '../../../app/app-menu';
import { PATHS } from '../../../app/paths';
import type { ScannerSession } from '../../../services/scanner/barcode-scanner';
import { VerifyPassService } from './verify-pass.service';
import {
  formatVerifiedAt,
  type CheckDecision,
  type VerifiedReceipt,
  type VerifyState,
} from './verify-pass-state';
import { el, formatMoney, icon } from '../../../ui';
import { renderReceiptLines } from '../receipt-lines';

type Copy = ViewContext['strings']['staff']['verify'];

/**
 * Screen 7 — staff verification (`/staff/verificar`). The staff member points the camera at the
 * shopper's receipt QR; the server says whether it is genuine and paid, and the audit policy
 * decides between "go" and a quick count of the items.
 *
 * Nothing here decides a verdict: the verdict comes from the server, which checks the signature
 * and the payment record. The screen only shows it and records the quick check.
 */
export class VerifyPassView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;
  private service: VerifyPassService | null = null;
  private state: VerifyState = { kind: 'scanning' };
  private session: ScannerSession | null = null;
  private video: HTMLVideoElement | null = null;
  private starting = false;

  connectedCallback(): void {
    const context = this.context;
    if (!context) return;
    this.classList.add('staff-verify', 'at-screen');
    this.service = new VerifyPassService(context.services);
    this.render();
    void this.boot();
  }

  /**
   * Opened directly (typed URL, reload, bookmark), the device may not hold the staff stores yet:
   * only `/staff` used to read them. Read them from the account session first (#388), so a
   * signed-in seller or reviewer lands on the scanner instead of "Tu sesión terminó".
   */
  private async boot(): Promise<void> {
    const service = this.service;
    if (!service) return;
    const provisioned = await service.provision();
    if (!this.isConnected) return;
    if (provisioned === 'session') {
      this.setState({ kind: 'unauthorized' });
      return;
    }
    if (provisioned !== 'ok') {
      this.setState({ kind: 'failure', error: provisioned });
      return;
    }
    const session = service.session();
    if (!session) this.setState({ kind: 'unauthorized' });
    else if (session.stores.length === 0) this.setState({ kind: 'no-stores' });
    else void this.startCamera();
  }

  disconnectedCallback(): void {
    this.stopCamera();
  }

  private setState(next: VerifyState): void {
    this.state = next;
    if (!this.isConnected) return;
    this.render();
    if (next.kind !== 'scanning' && next.kind !== 'verifying') {
      // The result panel or the failure is what the staff member must read next.
      this.querySelector<HTMLElement>('.staff-verify__panel-title, at-error-state .at-error__heading')?.focus(
        { preventScroll: true },
      );
    }
  }

  private async startCamera(): Promise<void> {
    if (this.starting || this.session) return;
    this.starting = true;
    this.setState({ kind: 'scanning' });
    // Read the video *after* the render above: `setState` rebuilds the scanner and replaces the
    // previous <video>, and calling `play()` on the detached element rejects as `unavailable`
    // (observed with a canvas-backed camera stream on a multi-store account, #339).
    const video = this.video;
    if (!video) {
      this.starting = false;
      return;
    }
    const started = await this.context?.services.qr.start(video, (text) => {
      if (text !== null) void this.verify(text);
    });
    this.starting = false;
    if (!started) return;
    if (!started.ok) {
      this.setState({ kind: 'camera-error', error: started.error });
      return;
    }
    // The screen may have moved on while the camera was warming up.
    if (this.state.kind !== 'scanning') {
      started.value.stop();
      return;
    }
    this.session = started.value;
  }

  private async verify(qrToken: string): Promise<void> {
    if (!this.service || this.state.kind !== 'scanning') return;
    this.stopCamera();
    this.setState({ kind: 'verifying' });
    this.setState(await this.service.verify(qrToken));
  }

  private stopCamera(): void {
    this.session?.stop();
    this.session = null;
  }

  private retry(): void {
    // A failure while reading the stores (offline on a direct open) retries that read first.
    if (!this.service?.session()) {
      this.setState({ kind: 'scanning' });
      void this.boot();
      return;
    }
    this.stopCamera();
    this.setState({ kind: 'scanning' });
    this.render();
    void this.startCamera();
  }

  private render(): void {
    const context = this.context;
    if (!context) return;
    const copy = context.strings.staff.verify;
    const state = this.state;
    this.replaceChildren(this.head(copy, state));

    switch (state.kind) {
      case 'scanning':
      case 'verifying':
        this.append(this.scanner(copy, state.kind === 'verifying'));
        return;
      case 'camera-error':
        this.append(this.cameraProblem(copy, state.error));
        return;
      case 'failure':
        this.append(this.failure(copy, state.error));
        return;
      case 'unauthorized':
        this.append(this.sessionLost(copy));
        return;
      case 'no-stores':
        this.append(this.noStores(copy));
        return;
      case 'result':
        this.append(this.result(copy, state));
        return;
    }
  }

  private head(copy: Copy, state: VerifyState): HTMLElement {
    const head = el('header', 'staff-verify__head');
    const back = el('a', 'staff-verify__back');
    back.href = PATHS.staff;
    back.append(icon('arrow-left'), el('span', '', copy.back));

    const bar = el('div', 'staff-verify__bar');
    bar.append(back);
    if (this.context) bar.append(createMenuTrigger(this.context.strings, this.context.openMenu));

    // Scanning is the instruction; a result or a failure is the screen itself, so it says the
    // neutral title instead of telling the staff member to scan while the state says otherwise.
    const instruction =
      state.kind === 'scanning' || state.kind === 'verifying' || state.kind === 'camera-error';
    const h1 = el('h1', 'staff-verify__title', instruction ? copy.heading : copy.title);
    h1.tabIndex = -1;
    head.append(bar, h1);
    if (state.kind === 'scanning') head.append(el('p', 'staff-verify__lede', copy.lede));
    return head;
  }

  private scanner(copy: Copy, busy: boolean): HTMLElement {
    const stage = el('div', 'staff-verify__stage');
    const video = el('video', 'staff-verify__video');
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('aria-hidden', 'true');
    this.video = video;

    const frame = el('div', 'staff-verify__frame');
    frame.setAttribute('aria-hidden', 'true');
    stage.append(video, frame, el('p', 'staff-verify__status', busy ? copy.verifying : copy.scanning));
    return stage;
  }

  /** The camera refused: a permission or a device problem, not a failure of the receipt. */
  private cameraProblem(copy: Copy, problem: 'denied' | 'unsupported' | 'unavailable'): HTMLElement {
    const detail = copy.cameraErrors[problem];
    const action = 'action' in detail ? detail.action : null;
    return this.errorState(
      cameraError(problem),
      detail,
      'camera-off',
      action === null ? [] : [this.retryAction(action)],
      // Another app holding the camera or a missing permission is a warning, not a red error.
      'warning',
      false,
    );
  }

  /** A verification the server could not answer; the copy depends on why (never a guess). */
  private failure(copy: Copy, error: AppError): HTMLElement {
    const byCode: Partial<Record<string, { copy: ErrorCopy; icon: ErrorIcon }>> = {
      'network-unavailable': { copy: copy.errors.offline, icon: 'offline' },
      'validation-failed': { copy: copy.errors.invalidCode, icon: 'qr-code' },
      'rate-limited': { copy: copy.errors.rateLimited, icon: 'clock' },
    };
    const view = byCode[error.code] ?? { copy: copy.errors.unavailable, icon: 'warning' as ErrorIcon };
    const actions = view.copy.action ? [this.retryAction(view.copy.action)] : [];
    // A lost response is the same physical scan: retry it with its own scanId instead of asking
    // the staff member to scan again, which the server would count as a second scan (#298).
    const retrySameScan = error.code === 'network-unavailable' && this.service?.hasPendingScan() === true;
    return this.errorState(
      error,
      view.copy,
      view.icon,
      actions,
      error.kind === 'offline' ? 'info' : 'warning',
      true,
      retrySameScan ? () => void this.retryPending() : undefined,
    );
  }

  /** Re-sends the failed scan under its original id; never restarts the camera. */
  private async retryPending(): Promise<void> {
    if (!this.service || this.state.kind !== 'failure') return;
    this.setState({ kind: 'verifying' });
    const state = await this.service.retryPending();
    if (state === null) this.retry();
    else this.setState(state);
  }

  /** No store assigned: there is nothing to verify, so the camera never opens (#339). */
  private noStores(copy: Copy): HTMLElement {
    const empty = this.context?.strings.staff.home.noStores;
    return this.message(
      empty?.title ?? copy.title,
      empty?.body ?? copy.title,
      copy.back,
      () => void this.context?.navigate(PATHS.staff),
    );
  }

  /** No staff session: the way back is the one login, never `/staff` (which would loop). */
  private sessionLost(copy: Copy): HTMLElement {
    return this.errorState(
      appError({ kind: 'auth', code: 'unauthorized' }),
      copy.sessionLost,
      'shield',
      [
        {
          label: copy.sessionLost.action,
          recovery: {
            kind: 'navigate',
            path: `${PATHS.access}?motivo=sesion&volver=${encodeURIComponent(PATHS.staff)}`,
          },
          primary: true,
        },
      ],
      'warning',
      false,
    );
  }

  private retryAction(label: string): ErrorAction {
    return { label, recovery: { kind: 'retry' }, primary: true };
  }

  /**
   * The shared error state (ADR-0015): what happened, what to do, the `ALT-XXXXX` reference and
   * the copyable diagnosis the staff member can hand to their encargado.
   */
  private errorState(
    error: AppError,
    copy: ErrorCopy,
    icon: ErrorIcon,
    actions: readonly ErrorAction[],
    tone: ErrorTone,
    support: boolean,
    onRetry?: () => void,
  ): HTMLElement {
    const strings = this.context?.strings;
    if (!strings) return el('div');
    const presentation = presentError(error, {
      strings,
      route: typeof location === 'undefined' ? PATHS.staffVerify : location.pathname,
      at: new Date(),
      online: this.context?.services.connectivity.online ?? true,
      userAgent: navigator.userAgent,
      copy,
      icon,
      tone,
      actions,
    });
    return renderErrorState(
      presentation,
      {
        onRetry: onRetry ?? (() => this.retry()),
        onNavigate: (path) => void this.context?.navigate(path),
      },
      { headingLevel: 2, retryOnOnline: error.kind === 'offline', showSupport: support },
    );
  }

  private message(
    title: string,
    body: string,
    action: string | null,
    onAction: (() => void) | null,
    customAction?: HTMLElement,
  ): HTMLElement {
    const panel = el('section', 'staff-verify__panel');
    const h2 = el('h2', 'staff-verify__panel-title', title);
    h2.tabIndex = -1;
    panel.append(h2, el('p', 'staff-verify__panel-body', body));
    if (customAction) panel.append(customAction);
    else if (action && onAction) {
      const button = el('button', 'at-button at-button--primary at-button--block', action);
      button.type = 'button';
      button.addEventListener('click', onAction);
      panel.append(button);
    }
    return panel;
  }

  private result(copy: Copy, state: Extract<VerifyState, { kind: 'result' }>): HTMLElement {
    const { verdict, receipt, decision } = state;
    if (verdict === 'valid' && receipt !== null && decision !== null && decision.required) {
      return this.check(copy, receipt, decision.reason);
    }
    // A reused pass is a genuine, paid purchase someone scanned before (the screenshot case):
    // the API still returns its receipt, so staff compare the bag and record the outcome (#297).
    if (verdict === 'already-verified' && receipt !== null) return this.reused(copy, receipt);
    if (verdict === 'valid') return this.pass(copy, receipt);
    const detail = copy.verdicts[verdict];
    return this.message(detail.title, detail.body, copy.scanAgain, () => this.retry());
  }

  /**
   * A reused pass: first the warning that it was scanned before, then the same quick check a
   * required valid receipt gets, so the outcome can still reach the store's differences (#85).
   */
  private reused(copy: Copy, receipt: VerifiedReceipt): HTMLElement {
    const result = el('div', 'staff-verify__result');
    result.append(this.reusedWarning(copy, receipt), this.check(copy, receipt, null));
    return result;
  }

  /** The reused warning carries the first-scan time; its heading is what the state focus announces. */
  private reusedWarning(copy: Copy, receipt: VerifiedReceipt): HTMLElement {
    const detail = copy.verdicts['already-verified'];
    const panel = el('section', 'staff-verify__panel staff-verify__panel--reused');
    const mark = el('span', 'staff-verify__mark staff-verify__mark--warning');
    mark.append(icon('warning'));
    mark.setAttribute('aria-hidden', 'true');
    const h2 = el('h2', 'staff-verify__panel-title', detail.title);
    h2.tabIndex = -1;
    // A reused pass always has a first scan; an older record without it keeps the plain body.
    const body =
      receipt.firstVerifiedAt === null
        ? detail.body
        : detail.reusedBody(formatVerifiedAt(receipt.firstVerifiedAt));
    panel.append(mark, h2, el('p', 'staff-verify__panel-body', body));
    return panel;
  }

  private pass(copy: Copy, receipt: Extract<VerifyState, { kind: 'result' }>['receipt']): HTMLElement {
    const panel = el('section', 'staff-verify__panel staff-verify__panel--pass');
    const mark = el('span', 'staff-verify__mark');
    mark.append(icon('check-circle'));
    mark.setAttribute('aria-hidden', 'true');
    const h2 = el('h2', 'staff-verify__panel-title', copy.pass.title);
    h2.tabIndex = -1;
    panel.append(mark, h2, el('p', 'staff-verify__panel-body', copy.pass.body));
    panel.append(this.facts(copy, receipt));

    const again = el('button', 'at-button at-button--primary at-button--block', copy.pass.action);
    again.type = 'button';
    again.addEventListener('click', () => this.retry());
    panel.append(again);
    return panel;
  }

  private check(copy: Copy, receipt: VerifiedReceipt, reason: CheckDecision['reason'] | null): HTMLElement {
    const panel = el('section', 'staff-verify__panel staff-verify__panel--check');
    const h2 = el('h2', 'staff-verify__panel-title', copy.check.title);
    h2.tabIndex = -1;
    panel.append(h2);
    // Only a required valid receipt carries a reason; a reused pass has no exit decision of its own.
    if (reason !== null) panel.append(el('p', 'staff-verify__panel-body', copy.check.reasons[reason]));
    panel.append(el('p', 'staff-verify__hint', copy.check.body));
    // Whose pass this is matters when one account serves several stores (#339).
    const store = this.storeFact(copy, receipt);
    if (store !== null) {
      const facts = el('dl', 'staff-verify__facts');
      facts.append(store);
      panel.append(facts);
    }

    // The same renderer the staff panel uses to open the receipt behind a difference (#85).
    const strings = this.context?.strings;
    const lineCopy = strings?.staff.receiptLines;
    if (strings && lineCopy) {
      panel.append(
        renderReceiptLines(receipt.lines, lineCopy, {
          subtotalCentavos: receipt.subtotalCentavos,
          discounts: receipt.discounts,
          totalCentavos: receipt.totalCentavos,
          copy: strings.pricing,
        }),
      );
    }
    // A discounted receipt gets the summary (which says "Pagado"); a normal one keeps its line.
    if (receipt.discounts.length === 0) {
      panel.append(el('p', 'staff-verify__paid', copy.check.paid(formatMoney(receipt.totalCentavos))));
    }

    const good = el('button', 'at-button at-button--primary at-button--block', copy.check.allGood);
    good.type = 'button';
    // Clearing the check is a state change of its own: the panel becomes the "go" pass.
    good.addEventListener('click', () => {
      void this.service?.record(receipt.receiptId, 'matched');
      // The check is cleared, so the result a first scan would get applies: the pass.
      this.setState({ kind: 'result', verdict: 'valid', receipt, decision: null });
    });

    const mismatch = el('button', 'at-button at-button--secondary at-button--block', copy.check.mismatch);
    mismatch.type = 'button';
    mismatch.addEventListener('click', () => {
      void this.service?.record(receipt.receiptId, 'mismatch');
      this.replaceChildren(this.head(copy, this.state));
      this.append(
        this.message(copy.check.title, copy.check.mismatchHelp, copy.scanAgain, () => this.retry()),
      );
    });
    panel.append(good, mismatch);
    return panel;
  }

  private facts(copy: Copy, receipt: Extract<VerifyState, { kind: 'result' }>['receipt']): HTMLElement {
    const facts = el('dl', 'staff-verify__facts');
    if (!receipt) return facts;
    const store = this.storeFact(copy, receipt);
    if (store !== null) facts.append(store);
    const total = el('div', 'staff-verify__fact');
    total.append(el('dt', '', copy.facts.total), el('dd', '', formatMoney(receipt.totalCentavos)));
    facts.append(total);
    // The pass is valid; staff must see it proves a simulated purchase, not a real charge (#397).
    if (receipt.simulated) {
      const simulated = el('div', 'staff-verify__fact staff-verify__fact--simulated');
      simulated.append(
        el('dt', '', copy.facts.simulated),
        el('dd', 'staff-verify__simulated', copy.facts.simulatedHelp),
      );
      facts.append(simulated);
    }
    return facts;
  }

  /**
   * The store the receipt belongs to (#339): the scanner never asks which store, the pass says it,
   * and the person at the door sees whose receipt this is.
   */
  private storeFact(copy: Copy, receipt: VerifiedReceipt): HTMLElement | null {
    if (receipt.storeName.length === 0) return null;
    const fact = el('div', 'staff-verify__fact');
    fact.append(el('dt', '', copy.facts.store), el('dd', 'staff-verify__store', receipt.storeName));
    return fact;
  }
}
