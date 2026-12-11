/**
 * Al Tiro UI kit: tokens, base styles, icons and primitives. Import once from the app entry.
 * `ui/` depends on nothing else in the app (no features, services or copy).
 */
import '@fontsource-variable/bricolage-grotesque/wght.css';
import '@fontsource-variable/instrument-sans/wght.css';
import './tokens.css';
import './icons.css';
import './base.css';
// `components.css` split by concern (#194); the order is the cascade order of the old sheet.
import './components/type.css';
import './components/actions.css';
import './components/surfaces.css';
import './components/navigation.css';
import './components/content.css';
import './components/feedback.css';
import './forms.css';
import { AtBottomSheet } from './elements/bottom-sheet';
import { AtCopyValue } from './elements/copy-value';
import { AtDemoAccounts } from './elements/demo-accounts';
import { AtDemoNotice } from './elements/demo-notice';
import { AtErrorState } from './elements/error-state';
import { AtPrice } from './elements/price';
import { AtQuantityStepper } from './elements/quantity-stepper';
import { AtToastRegion } from './elements/toast-region';

export { formatMoney, splitMoney } from './format';
export { announce, announcer, el, icon } from './dom';
export { createBand, createEmptyState, createWordmark } from './patterns';
export type { BandOptions, EmptyStateOptions } from './patterns';
export { createPriceSummary, MINUS_SIGN } from './price-summary';
export type { PriceSummaryCopy, PriceSummaryDiscount, PriceSummaryOptions } from './price-summary';
export { createField } from './field';
export type { FieldOptions, FieldParts, FieldPartsWithError } from './field';
export { logoMarkHtml } from './brand/logo-mark';
export { renderQrSvg } from './qr';
export {
  AtBottomSheet,
  AtCopyValue,
  AtDemoAccounts,
  AtDemoNotice,
  AtErrorState,
  AtPrice,
  AtQuantityStepper,
  AtToastRegion,
};
export { DEMO_NOTICE_TOGGLE, type DemoNoticeToggleDetail } from './elements/demo-notice';
export {
  DEMO_ACCOUNT_PICK,
  DEMO_ACCOUNTS_TOGGLE,
  type DemoAccountPickDetail,
  type DemoAccountsToggleDetail,
  type DemoAccountItem,
} from './elements/demo-accounts';
export type { ErrorStateHeadingLevel, ErrorStateTone } from './elements/error-state';
export type { ToastOptions, ToastTone } from './elements/toast-region';

const ELEMENTS: Record<string, CustomElementConstructor> = {
  'at-price': AtPrice,
  'at-quantity-stepper': AtQuantityStepper,
  'at-bottom-sheet': AtBottomSheet,
  'at-toast-region': AtToastRegion,
  'at-error-state': AtErrorState,
  'at-demo-notice': AtDemoNotice,
  'at-copy-value': AtCopyValue,
  'at-demo-accounts': AtDemoAccounts,
};

/** Registers every custom element once (safe to call more than once). */
export function defineElements(registry: CustomElementRegistry = customElements): void {
  for (const [name, element] of Object.entries(ELEMENTS)) {
    if (!registry.get(name)) registry.define(name, element);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'at-price': AtPrice;
    'at-quantity-stepper': AtQuantityStepper;
    'at-bottom-sheet': AtBottomSheet;
    'at-toast-region': AtToastRegion;
    'at-error-state': AtErrorState;
    'at-demo-notice': AtDemoNotice;
    'at-copy-value': AtCopyValue;
    'at-demo-accounts': AtDemoAccounts;
  }
}
