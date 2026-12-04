import { accountPhase, type PaymentsState } from './merchant-payments-state';

/**
 * Accessibility focus after a state change (#184, extracted from the view). It only reads the
 * rendered DOM: the view calls it with the element it just rendered, so the rule "a screen change
 * moves focus to what changed" stays in one small, testable place.
 */
export function announceStateChange(
  root: Pick<ParentNode, 'querySelector'>,
  before: PaymentsState,
  next: PaymentsState,
): void {
  const focus = (selector: string): void => {
    root.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  };
  if (next.kind === 'status') {
    const phase = accountPhase(next.account);
    // A successful rotation is a one-shot confirmation that outranks the phase change focus
    // (the deadline is the point of this transition).
    if (next.rotated) return focus('.merchant-payments__rotated');
    const previousPhase = before.kind === 'status' ? accountPhase(before.account) : null;
    // A new phase is a real state change: move focus to its heading so it is announced.
    if (previousPhase !== phase) return focus('.merchant-payments__status-title');
    // Opening the offboarding confirmation moves focus to what it will delete.
    if (next.confirmingDisconnect && before.kind === 'status' && !before.confirmingDisconnect) {
      return focus('.merchant-payments__confirm .merchant-payments__section-title');
    }
    if (next.checked) return focus('.merchant-payments__checked');
    if (next.error !== null && before.kind === 'status' && before.error === null) {
      return focus('.merchant-payments__error');
    }
    return;
  }
  if (next.kind === 'error' && before.kind !== 'error') return focus('.merchant-payments__status-title');
  // The rotation form replaced the status: move focus to its heading so the change is announced.
  if (next.kind === 'form' && next.mode === 'rotate' && before.kind === 'status') {
    return focus('.merchant-payments__rotate-heading');
  }
  // Offboarding finished: the connect form is the next step, so put the cursor in it.
  if (next.kind === 'form' && before.kind === 'status') return focus('input[name="apiKey"]');
  if (next.kind === 'form' && next.error !== null && before.kind === 'form' && before.error === null) {
    const field = root.querySelector<HTMLElement>('[aria-invalid="true"]');
    (field ?? root.querySelector<HTMLElement>('.merchant-payments__error'))?.focus({
      preventScroll: true,
    });
  }
}
