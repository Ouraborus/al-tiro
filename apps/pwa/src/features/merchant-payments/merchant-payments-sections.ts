import type { PaymentAccountDto } from '@al-tiro/contracts';
import type { ViewContext } from '../../app/feature';
import { PATHS } from '../../app/paths';
import { createBand, createField, el, icon } from '../../ui';
import {
  accountPhase,
  formatOverlapDeadline,
  type ConnectFields,
  type PaymentsError,
  type PaymentsState,
} from './merchant-payments-state';

/** The screen's copy object, shared by the view and these pure section builders (#184). */
export type PaymentsCopy = ViewContext['strings']['merchantPayments'];
export type PaymentsPhase = 'suspended' | 'pending' | 'processing' | 'error' | 'restricted' | 'live';
export type FieldName = keyof ConnectFields;
type StatusState = Extract<PaymentsState, { kind: 'status' }>;

const BADGE_TONES: Record<PaymentsPhase, string> = {
  suspended: 'at-badge at-badge--danger',
  pending: 'at-badge at-badge--waiting at-badge--live',
  processing: 'at-badge at-badge--waiting at-badge--live',
  error: 'at-badge at-badge--danger',
  // HACKATHON(#31): remove after Hackatón México 2026
  // Demo mode is not waiting on anyone: a neutral badge, not cempasúchil.
  restricted: 'at-badge',
  live: 'at-badge at-badge--brand',
};

/** The top band: back to the store form, the app menu and the screen heading. */
export function paymentsBand(
  copy: PaymentsCopy,
  appName: string,
  menuTrigger: (strings: ViewContext['strings'], openMenu: (() => void) | undefined) => HTMLElement | null,
  openMenu: (() => void) | undefined,
  strings: ViewContext['strings'],
): HTMLElement {
  const back = el('a', 'at-icon-button merchant-payments__back');
  back.href = PATHS.merchantOnboarding;
  back.setAttribute('aria-label', copy.back);
  back.append(icon('arrow-left'));
  const actions: HTMLElement[] = [back];
  const menu = menuTrigger(strings, openMenu);
  if (menu) actions.push(menu);
  return createBand({
    appName,
    className: 'merchant-payments__band',
    actions,
    title: copy.heading,
    lede: copy.lede,
  });
}

/** The first paint before the account is read. */
export function loadingBody(copy: PaymentsCopy): HTMLElement {
  const content = el('div', 'merchant-payments__content');
  content.setAttribute('aria-busy', 'true');
  const title = el('p', 'merchant-payments__loading', copy.loading);
  title.setAttribute('role', 'status');
  const skeleton = el('div', 'at-surface merchant-payments__skeleton');
  skeleton.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 3; i++) skeleton.append(el('span', 'at-skeleton merchant-payments__skeleton-line'));
  content.append(title, skeleton);
  return content;
}

/** Explains the rotation overlap *before* the merchant sends the new credentials. */
export function rotateExplanation(copy: PaymentsCopy, demo: boolean): HTMLElement {
  const section = el('section', 'merchant-payments__rotate at-surface');
  const heading = el('h2', 'merchant-payments__section-title merchant-payments__rotate-heading');
  heading.id = 'merchant-payments-rotate-heading';
  heading.textContent = copy.rotate.heading;
  heading.tabIndex = -1;
  section.append(heading);
  if (demo) {
    // HACKATHON(#31): remove after Hackatón México 2026. Nothing is stored, so no overlap.
    section.append(el('p', 'merchant-payments__section-body', copy.hackathon.body));
    return section;
  }
  const points = el('ul', 'merchant-payments__rotate-points');
  for (const point of copy.rotate.points) points.append(el('li', '', point));
  section.append(points);
  return section;
}

/** The webhook URL the merchant must paste into pey, with its copy button and live feedback. */
export function webhookSection(
  copy: PaymentsCopy,
  url: string,
  onCopy: (feedback: HTMLElement) => void,
): HTMLElement {
  const section = el('section', 'merchant-payments__webhook at-surface');
  section.append(el('h2', 'merchant-payments__section-title', copy.webhook.heading));
  section.append(el('p', 'merchant-payments__section-body', copy.webhook.body));

  const urlRow = el('div', 'merchant-payments__url-row');
  urlRow.append(el('code', 'merchant-payments__url', url));
  section.append(urlRow);

  const feedback = el('span', 'merchant-payments__copy-feedback');
  feedback.id = 'merchant-payments-copy-feedback';
  feedback.setAttribute('role', 'status');
  const copyButton = el(
    'button',
    'at-button at-button--secondary merchant-payments__copy',
    copy.webhook.copy,
  );
  copyButton.type = 'button';
  copyButton.setAttribute('aria-describedby', feedback.id);
  copyButton.addEventListener('click', () => onCopy(feedback));
  section.append(copyButton, feedback);
  return section;
}

/** What pey will ask the merchant after they connect (activation expectations). */
export function activationNote(copy: PaymentsCopy): HTMLElement {
  const note = el('section', 'merchant-payments__activation');
  note.append(el('h2', 'merchant-payments__section-title', copy.activation.heading));
  note.append(el('p', 'merchant-payments__section-body', copy.activation.body));
  return note;
}

/**
 * HACKATHON(#31): remove after Hackatón México 2026
 * What the merchant reads before pasting anything when the store runs in demo mode.
 */
export function hackathonNote(copy: PaymentsCopy): HTMLElement {
  const note = el('section', 'merchant-payments__activation merchant-payments__hackathon');
  note.append(el('h2', 'merchant-payments__section-title', copy.hackathon.heading));
  note.append(el('p', 'merchant-payments__section-body', copy.hackathon.body));
  return note;
}

/** The dashboard link; a store still simulated counts demo sales too. */
export function metricsAction(copy: PaymentsCopy, storeId: string): HTMLAnchorElement {
  const metrics = el('a', 'at-button at-button--ghost at-button--block', copy.metrics);
  // Preselect this store in `/panel`; the dashboard re-reads the list and ignores foreign ids.
  metrics.href = PATHS.merchantMetricsFor(storeId);
  return metrics;
}

/** One credential field; the key and webhook secret are never rendered after connecting. */
export function credentialFields(
  copy: PaymentsCopy,
  values: ConnectFields,
  onInput: (name: FieldName, value: string) => void,
): HTMLElement[] {
  const nodes: HTMLElement[] = [];
  const add = (name: FieldName, label: string, hint: string, type: 'text' | 'password') => {
    const id = `merchant-payments-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
    // One-time credentials share the app's field look (ui/field.ts); the screen only wires state.
    const { field, input } = createField({
      id,
      name,
      type,
      label,
      hint,
      value: values[name],
      autocomplete: 'off',
      maxLength: 512,
      autocorrect: 'off',
      autocapitalize: 'none',
      spellcheck: false,
    });
    input.addEventListener('input', () => onInput(name, input.value));
    nodes.push(field);
  };
  add('apiKey', copy.fields.apiKey, copy.fields.apiKeyHint, 'text');
  add('webhookSecret', copy.fields.webhookSecret, copy.fields.webhookSecretHint, 'password');
  add('apiKeyId', copy.fields.apiKeyId, copy.fields.apiKeyIdHint, 'text');
  add('bankAccountId', copy.fields.bankAccountId, copy.fields.bankAccountIdHint, 'text');
  return nodes;
}

/** Error paragraph used by both the form and the status card. */
export function inlineError(
  copy: PaymentsCopy,
  error: PaymentsError | null,
  text: (copy: PaymentsCopy, error: PaymentsError) => string,
): HTMLElement {
  const node = el('p', 'merchant-payments__error');
  node.setAttribute('role', 'status');
  node.hidden = error === null;
  if (error !== null) node.textContent = text(copy, error);
  return node;
}

/**
 * The status card (badge, phase copy, one-shot notes, suspension reason and inline error). Pure:
 * no state, no listeners; the view decides what happens next.
 */
export function statusCard(
  copy: PaymentsCopy,
  state: StatusState,
  errorText: (copy: PaymentsCopy, error: PaymentsError) => string,
): HTMLElement {
  const phase = accountPhase(state.account);
  const status = copy.states[phase === 'demo' ? 'pending' : phase];
  const card = el('section', 'at-surface merchant-payments__status-card');
  if (phase === 'live') {
    const celebrate = el('span', 'merchant-payments__celebrate');
    celebrate.append(icon('check-circle'));
    card.append(celebrate);
  }
  card.append(el('span', BADGE_TONES[phase === 'demo' ? 'pending' : phase], status.badge));
  const heading = el('h2', 'merchant-payments__status-title', status.heading);
  heading.tabIndex = -1;
  card.append(heading, el('p', 'merchant-payments__section-body', status.body));
  // The server says why it cannot charge (rejected key, CoDi error): tell the merchant the fix.
  const reason = state.account.suspensionReason;
  if (reason !== null) card.append(el('p', 'merchant-payments__reason', copy.suspensionReasons[reason]));
  // HACKATHON(#31): remove after Hackatón México 2026. Demo mode stores nothing.
  const demo = !state.account.livePaymentsAllowed;
  if (state.saved) {
    card.append(el('p', 'merchant-payments__note', demo ? copy.hackathon.saved : copy.saved));
  }
  if (state.checked) {
    const checked = el('p', 'merchant-payments__checked', demo ? copy.hackathon.checked : copy.checked);
    checked.setAttribute('role', 'status');
    checked.tabIndex = -1;
    card.append(checked);
  }
  appendSections(copy, state, card);
  card.append(inlineError(copy, state.error, errorText));
  if (phase === 'pending' || phase === 'processing' || phase === 'demo') {
    card.append(activationNote(copy));
  }
  return card;
}

function appendSections(copy: PaymentsCopy, state: StatusState, card: HTMLElement): void {
  // HACKATHON(#31): remove after Hackatón México 2026. Demo mode stores nothing.
  const demo = !state.account.livePaymentsAllowed;
  // The window the retired webhook secret stays valid: exactly when it stops (issue #109).
  const retiredAt = state.account.previousWebhookSecretExpiresAt;
  if (state.rotated) {
    const rotated = el(
      'p',
      'merchant-payments__rotated',
      demo
        ? copy.hackathon.rotated
        : retiredAt === null
          ? copy.rotate.successNoDeadline
          : copy.rotate.success(formatOverlapDeadline(retiredAt)),
    );
    rotated.setAttribute('role', 'status');
    rotated.tabIndex = -1;
    card.append(rotated);
  } else if (retiredAt !== null) {
    // Still inside the overlap window after the one-shot note is gone: keep the deadline visible.
    card.append(el('p', 'merchant-payments__overlap', copy.rotate.overlap(formatOverlapDeadline(retiredAt))));
  }
}

/** Rotation entry point available on every connected phase, including suspended. */
export function rotateAction(
  copy: PaymentsCopy,
  account: PaymentAccountDto,
  onRotate: (account: PaymentAccountDto) => void,
): HTMLButtonElement {
  const action = el(
    'button',
    'at-button at-button--secondary at-button--block merchant-payments__rotate-action',
    copy.rotate.action,
  );
  action.type = 'button';
  action.addEventListener('click', () => onRotate(account));
  return action;
}

/** Offboarding confirmation: says exactly what is deleted before deleting it. */
export function disconnectConfirm(
  copy: PaymentsCopy,
  state: StatusState,
  onConfirm: () => void,
  onCancel: () => void,
): HTMLElement {
  const box = el('section', 'merchant-payments__confirm at-surface');
  const heading = el('h2', 'merchant-payments__section-title', copy.disconnectConfirm.heading);
  heading.tabIndex = -1;
  box.append(heading, el('p', 'merchant-payments__section-body', copy.disconnectConfirm.body));

  const confirm = el(
    'button',
    'at-button at-button--danger at-button--block merchant-payments__confirm-disconnect',
    state.disconnecting ? copy.disconnecting : copy.disconnectConfirm.confirm,
  );
  confirm.type = 'button';
  confirm.disabled = state.disconnecting;
  if (state.disconnecting) confirm.setAttribute('aria-busy', 'true');
  confirm.addEventListener('click', onConfirm);

  const cancel = el(
    'button',
    'at-button at-button--secondary at-button--block merchant-payments__cancel-disconnect',
    copy.disconnectConfirm.cancel,
  );
  cancel.type = 'button';
  cancel.disabled = state.disconnecting;
  cancel.addEventListener('click', onCancel);

  box.append(confirm, cancel);
  return box;
}

/** The handlers the status action list needs; the view owns the state transitions behind them. */
export interface StatusActionHandlers {
  /** The store this device remembers for the screen, when it matches the route. */
  readonly store: { readonly entryPath: string } | null;
  readonly storeId: string;
  readonly onRefresh: () => void;
  readonly onRotate: (account: PaymentAccountDto) => void;
  readonly onStartDisconnect: () => void;
  readonly onConfirmDisconnect: () => void;
  readonly onCancelDisconnect: () => void;
}

/**
 * The action list for the current phase. The destructive one is always behind a confirmation,
 * which the view renders (and closes) through the handlers; this builder only renders.
 */
export function statusActions(
  copy: PaymentsCopy,
  phase: ReturnType<typeof accountPhase>,
  state: StatusState,
  handlers: StatusActionHandlers,
): HTMLElement {
  const actions = el('div', 'merchant-payments__actions');
  const rotate = rotateAction(copy, state.account, handlers.onRotate);

  if (phase === 'live') {
    if (handlers.store === null) {
      // The device does not remember which store this was: the way on is the store form.
      const back = el('a', 'at-button at-button--primary at-button--block', copy.back);
      back.href = PATHS.merchantOnboarding;
      actions.append(back);
    } else {
      actions.append(entryLink(copy, PATHS.merchantEntry(handlers.storeId), 'primary'));
    }
    actions.append(rotate, metricsAction(copy, handlers.storeId));
    return actions;
  }

  actions.append(refreshButton(copy, state, handlers.onRefresh), rotate);
  if (handlers.store !== null) {
    actions.append(entryLink(copy, PATHS.merchantEntry(handlers.storeId), 'secondary'));
  }
  actions.append(metricsAction(copy, handlers.storeId));
  if (state.confirmingDisconnect) {
    actions.append(disconnectConfirm(copy, state, handlers.onConfirmDisconnect, handlers.onCancelDisconnect));
    return actions;
  }
  actions.append(disconnectButton(copy, state, handlers.onStartDisconnect));
  return actions;
}

function entryLink(copy: PaymentsCopy, href: string, tone: 'primary' | 'secondary'): HTMLAnchorElement {
  const entry = el('a', `at-button at-button--${tone} at-button--block`, copy.entry);
  entry.href = href;
  return entry;
}

function refreshButton(copy: PaymentsCopy, state: StatusState, onRefresh: () => void): HTMLButtonElement {
  const refresh = el(
    'button',
    'at-button at-button--primary at-button--block merchant-payments__refresh',
    state.refreshing ? copy.refreshing : copy.refresh,
  );
  refresh.type = 'button';
  refresh.disabled = state.refreshing;
  if (state.refreshing) refresh.setAttribute('aria-busy', 'true');
  refresh.addEventListener('click', onRefresh);
  return refresh;
}

function disconnectButton(
  copy: PaymentsCopy,
  state: StatusState,
  onStartDisconnect: () => void,
): HTMLButtonElement {
  const disconnect = el(
    'button',
    'at-button at-button--danger at-button--block merchant-payments__disconnect',
    state.disconnecting ? copy.disconnecting : copy.disconnect,
  );
  disconnect.type = 'button';
  disconnect.disabled = state.disconnecting;
  if (state.disconnecting) disconnect.setAttribute('aria-busy', 'true');
  disconnect.addEventListener('click', onStartDisconnect);
  return disconnect;
}
