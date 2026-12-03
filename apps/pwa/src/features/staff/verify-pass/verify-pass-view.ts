import type { FeatureView, ViewContext } from '../../../app/feature';
import { createMenuTrigger } from '../../../app/app-menu';
import { PATHS } from '../../../app/paths';
import { formatMoney } from '../../../ui';
import type { ScannerSession } from '../../../services/scanner/barcode-scanner';
import { VerifyPassService } from './verify-pass.service';
import type { VerifyState } from './verify-pass-state';

type Copy = ViewContext['strings']['staff']['verify'];

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name: string): HTMLElement {
  const node = el('span', 'at-icon');
  node.style.setProperty('--icon', `var(--icon-${name})`);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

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
    this.classList.add('staff-verify');
    this.service = new VerifyPassService(context.services);
    this.render();
    if (this.service.session()) void this.startCamera();
    else this.setState({ kind: 'unauthorized' });
  }

  disconnectedCallback(): void {
    this.stopCamera();
  }

  private setState(next: VerifyState): void {
    this.state = next;
    if (!this.isConnected) return;
    this.render();
    if (next.kind === 'result' || next.kind === 'network') {
      this.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
    }
  }

  private async startCamera(): Promise<void> {
    const video = this.video;
    if (!video || this.starting || this.session) return;
    this.starting = true;
    this.setState({ kind: 'scanning' });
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
        this.append(this.cameraError(copy, state.error));
        return;
      case 'network':
        this.append(
          this.message(copy.network.title, copy.network.body, copy.network.action, () => this.retry()),
        );
        return;
      case 'unauthorized': {
        const action = el('a', 'at-button at-button--primary at-button--block', copy.sessionLost.action);
        action.href = PATHS.staff;
        this.append(this.message(copy.sessionLost.title, copy.sessionLost.body, null, null, action));
        return;
      }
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

    const h1 = el('h1', 'staff-verify__title', state.kind === 'result' ? copy.title : copy.heading);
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

  private cameraError(copy: Copy, error: 'denied' | 'unsupported' | 'unavailable'): HTMLElement {
    const detail = copy.cameraErrors[error];
    return this.message(detail.title, detail.body, 'action' in detail ? detail.action : null, () =>
      this.retry(),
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
    if (verdict === 'valid') return this.pass(copy, receipt);
    const detail = copy.verdicts[verdict];
    return this.message(detail.title, detail.body, copy.scanAgain, () => this.retry());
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

  private check(
    copy: Copy,
    receipt: NonNullable<Extract<VerifyState, { kind: 'result' }>['receipt']>,
    reason: NonNullable<Extract<VerifyState, { kind: 'result' }>['decision']>['reason'],
  ): HTMLElement {
    const panel = el('section', 'staff-verify__panel staff-verify__panel--check');
    const h2 = el('h2', 'staff-verify__panel-title', copy.check.title);
    h2.tabIndex = -1;
    panel.append(h2, el('p', 'staff-verify__panel-body', copy.check.reasons[reason]));
    panel.append(el('p', 'staff-verify__hint', copy.check.body));

    const list = el('ul', 'staff-verify__items');
    for (const line of receipt.lines) {
      const item = el('li', 'staff-verify__item');
      const detail =
        line.kind === 'unit'
          ? copy.check.unitLine(line.quantity, formatMoney(line.unitPriceCentavos))
          : `${line.grams} g`;
      item.append(
        el('span', 'staff-verify__item-name', line.name),
        el('span', 'staff-verify__item-qty', detail),
      );
      list.append(item);
    }
    panel.append(list);
    panel.append(el('p', 'staff-verify__paid', copy.check.paid(formatMoney(receipt.totalCentavos))));

    const good = el('button', 'at-button at-button--primary at-button--block', copy.check.allGood);
    good.type = 'button';
    // Clearing the check is a state change of its own: the panel becomes the "go" pass.
    good.addEventListener('click', () => {
      void this.service?.record(receipt.receiptId, 'matched');
      this.setState({
        kind: 'result',
        verdict: 'valid',
        receipt,
        decision: { required: false, reason },
      });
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
    const total = el('div', 'staff-verify__fact');
    total.append(el('dt', '', copy.facts.total), el('dd', '', formatMoney(receipt.totalCentavos)));
    facts.append(total);
    return facts;
  }
}
