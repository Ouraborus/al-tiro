/**
 * Minimal ambient typings for Google Identity Services (issue #117, ADR-0012).
 *
 * The provider injects `window.google` after `https://accounts.google.com/gsi/client` runs, so
 * these declarations describe only the surface the PWA uses: initialising the client id, the
 * credential callback and Google's official button. Kept as ambient types on purpose: the
 * alternative is a dependency on `@types/google.accounts` for three signatures.
 *
 * They are also the reason `services/google-sign-in.ts` can be tested with a plain fake object.
 */

interface GoogleGsiCredentialResponse {
  /** The signed JWT (ID token) the API verifies. Absent when Google returned no credential. */
  readonly credential?: string;
  /** How the merchant chose the account; diagnostic only, never trusted. */
  readonly select_by?: string;
}

interface GoogleGsiIdConfiguration {
  readonly client_id: string;
  readonly callback: (response: GoogleGsiCredentialResponse) => void;
  readonly ux_mode?: 'popup' | 'redirect';
  readonly use_fedcm_for_button?: boolean;
  readonly auto_select?: boolean;
}

interface GoogleGsiButtonOptions {
  readonly type?: 'standard' | 'icon';
  readonly theme?: 'outline' | 'filled_blue' | 'filled_black';
  readonly size?: 'large' | 'medium' | 'small';
  readonly text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
  readonly shape?: 'rectangular' | 'pill' | 'circle' | 'square';
  readonly logo_alignment?: 'left' | 'center';
  /** Width in CSS pixels: Google accepts 200–400 and renders the button at that size. */
  readonly width?: number;
  readonly locale?: string;
  /** Called when the merchant presses the button, before the credential arrives. */
  readonly click_listener?: () => void;
}

interface GoogleGsi {
  readonly accounts: {
    readonly id: {
      initialize(options: GoogleGsiIdConfiguration): void;
      renderButton(parent: HTMLElement, options: GoogleGsiButtonOptions): void;
      cancel(): void;
      disableAutoSelect(): void;
    };
  };
}

interface Window {
  /** Present only after the Google Identity Services client script has loaded. */
  google?: GoogleGsi;
}
