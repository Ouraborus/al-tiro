/**
 * Port: Google Identity Services, the external system behind "Continuar con Google" (#117,
 * ADR-0012). Every external dependency sits behind a port (AGENTS.md §2.3); the screen never
 * touches `window.google` and tests never touch the network.
 *
 * Contract:
 * - `available` is false when the build has no client id. The screen then renders no Google UI
 *   at all, exactly as before this feature.
 * - `mount(container, onCredential, onError)` lazily loads the provider the first time and renders
 *   Google's **official** button into `container`. It resolves with the cleanup that must run when
 *   the screen disconnects or re-renders: it removes Google's iframe and every listener, so a
 *   screen never ends up with two buttons.
 * - `onCredential` receives the signed ID token. It is a credential for one API call, never
 *   validated or trusted in the browser: the API verifies signature, audience and expiry.
 * - `onError` reports what happened *before* the API is reached:
 *   - `script-unavailable`: the GIS script did not load (offline, blocker, CSP). The form stays.
 *   - `cancelled`: the merchant opened Google and closed it without finishing. Neutral, not an
 *     error: nothing failed, they can try again or use the password.
 *   Every API failure (invalid token, 503, 429, offline) is a normal `ApiResult` from the API port.
 */

/** The signed ID token Google hands the browser after a successful sign-in. */
export interface GoogleCredential {
  readonly idToken: string;
}

/** Failures that happen inside the provider, before the Al Tiro API is called. */
export type GoogleSignInFailure = 'script-unavailable' | 'cancelled';

export interface GoogleSignIn {
  /** False when no client id is configured: the account screen shows no Google UI. */
  readonly available: boolean;
  /** Loads the provider on demand, renders the official button, and returns its cleanup. */
  mount(
    container: HTMLElement,
    onCredential: (credential: GoogleCredential) => void,
    onError: (failure: GoogleSignInFailure) => void,
  ): Promise<() => void>;
}

const GSIS_SRC = 'https://accounts.google.com/gsi/client';
/** A slow 4G phone: the script is ~150 KB, half a minute would feel broken. */
const LOAD_TIMEOUT_MS = 12_000;
/**
 * How long after the browser window gets focus back from Google's popup we wait for a credential
 * before calling it a cancellation (GIS has no documented "closed" event, see `mount`).
 */
const CANCEL_GRACE_MS = 1_500;

const MIN_BUTTON_WIDTH = 200;
const MAX_BUTTON_WIDTH = 400;
const FALLBACK_BUTTON_WIDTH = 320;

export interface GoogleIdentitySignInOptions {
  /** Public OAuth client id (`VITE_GOOGLE_CLIENT_ID`). Empty means the feature is off. */
  readonly clientId: string;
  /** Test seam: replace the network load (`accounts.google.com/gsi/client`). */
  readonly loadScript?: (doc: Document) => Promise<GoogleGsi>;
  /** Test seam: the document to mount into. The browser's document by default. */
  readonly document?: Document;
}

/** The official button follows the page's light or dark scheme, like the rest of the UI (DESIGN.md). */
const buttonTheme = (container: HTMLElement): 'outline' | 'filled_black' =>
  container.ownerDocument.defaultView?.matchMedia?.('(prefers-color-scheme: dark)').matches === true
    ? 'filled_black'
    : 'outline';

/** Google renders a button between 200 and 400 px wide; we ask for the space we actually have. */
const buttonWidth = (container: HTMLElement): number => {
  const measured = Math.floor(container.getBoundingClientRect().width || container.clientWidth);
  const width = measured > 0 ? measured : FALLBACK_BUTTON_WIDTH;
  return Math.max(MIN_BUTTON_WIDTH, Math.min(MAX_BUTTON_WIDTH, width));
};

/** One load per page: the script is big and Google's client keeps global state. */
let gsisRequest: Promise<GoogleGsi> | null = null;

const loadFromNetwork = (doc: Document): Promise<GoogleGsi> =>
  new Promise<GoogleGsi>((resolve, reject) => {
    const script = doc.createElement('script');
    script.src = GSIS_SRC;
    script.async = true;
    // Google serves this client from a mutable, versionless URL, so Subresource Integrity cannot
    // be used (modern-web-guidance: pin/integrity only immutable assets). Keep the merchant
    // screen's query string out of Google's logs; the client id itself is public.
    script.referrerPolicy = 'strict-origin-when-cross-origin';
    const timer = setTimeout(() => {
      script.remove();
      reject(new Error('The Google Identity Services client did not load in time'));
    }, LOAD_TIMEOUT_MS);
    script.addEventListener(
      'load',
      () => {
        clearTimeout(timer);
        const google = doc.defaultView?.google;
        if (google) resolve(google);
        else reject(new Error('The Google Identity Services client is missing after loading'));
      },
      { once: true },
    );
    script.addEventListener(
      'error',
      () => {
        clearTimeout(timer);
        script.remove();
        reject(new Error('The Google Identity Services client failed to load'));
      },
      { once: true },
    );
    doc.head.append(script);
  });

/** Loads the provider once per page, retrying a failed attempt on the next mount. */
const loadGsis = (doc: Document): Promise<GoogleGsi> => {
  const injected = doc.defaultView?.google;
  if (injected) return Promise.resolve(injected);
  gsisRequest ??= loadFromNetwork(doc).catch((error: unknown) => {
    gsisRequest = null;
    throw error instanceof Error ? error : new Error('The Google Identity Services client failed');
  });
  return gsisRequest;
};

const noop = (): void => undefined;

/**
 * Adapter: Google Identity Services in the browser. Renders the official button and forwards the
 * credential; it never inspects the token.
 */
export class GoogleIdentitySignIn implements GoogleSignIn {
  readonly available: boolean;
  private readonly clientId: string;
  private readonly doc: Document;
  private readonly loadScript: (doc: Document) => Promise<GoogleGsi>;

  constructor(options: GoogleIdentitySignInOptions) {
    this.clientId = options.clientId.trim();
    this.available = this.clientId.length > 0;
    this.doc = options.document ?? document;
    this.loadScript = options.loadScript ?? loadGsis;
  }

  async mount(
    container: HTMLElement,
    onCredential: (credential: GoogleCredential) => void,
    onError: (failure: GoogleSignInFailure) => void,
  ): Promise<() => void> {
    if (!this.available) return noop;

    let gsis: GoogleGsi;
    try {
      gsis = await this.loadScript(this.doc);
    } catch {
      onError('script-unavailable');
      return noop;
    }
    // The merchant can leave the screen while the script downloads: never mount into a detached
    // container, Google would keep an orphan button alive.
    if (!container.isConnected) return noop;

    const view = container.ownerDocument.defaultView;
    let disposed = false;
    let clicked = false;
    let credentialReceived = false;
    let cancelTimer: ReturnType<typeof setTimeout> | null = null;

    const checkCancelled = (): void => {
      if (!clicked || credentialReceived || disposed) return;
      cancelTimer ??= setTimeout(() => {
        cancelTimer = null;
        if (disposed || credentialReceived) return;
        clicked = false;
        onError('cancelled');
      }, CANCEL_GRACE_MS);
    };
    const onWindowFocus = (): void => {
      // The popup takes focus away; getting it back without a credential means it was closed.
      checkCancelled();
    };

    const id = gsis.accounts.id;
    id.initialize({
      client_id: this.clientId,
      callback: (response) => {
        if (disposed) return;
        const token = typeof response.credential === 'string' ? response.credential : '';
        if (token.length === 0) {
          onError('cancelled');
          return;
        }
        credentialReceived = true;
        if (cancelTimer !== null) {
          clearTimeout(cancelTimer);
          cancelTimer = null;
        }
        onCredential({ idToken: token });
      },
    });
    id.renderButton(container, {
      type: 'standard',
      theme: buttonTheme(container),
      size: 'large',
      shape: 'pill',
      text: 'continue_with',
      // The PWA is es-MX regardless of the phone's browser language (docs/UX_WRITING.md).
      locale: 'es',
      logo_alignment: 'left',
      width: buttonWidth(container),
      click_listener: () => {
        clicked = true;
      },
    });
    view?.addEventListener('focus', onWindowFocus);

    return () => {
      if (disposed) return;
      disposed = true;
      if (cancelTimer !== null) clearTimeout(cancelTimer);
      view?.removeEventListener('focus', onWindowFocus);
      // Remove Google's iframe: a re-render must never leave two buttons behind.
      container.replaceChildren();
    };
  }
}

export interface FakeGoogleSignInOptions {
  /** Defaults to true: a test that passes the fake usually wants to see the button. */
  readonly available?: boolean;
  /** The ID token the fake hands over when a test finishes sign-in. */
  readonly idToken?: string;
}

/**
 * Adapter: a scripted Google Identity Services for screen tests and demos. `mount` records the
 * callbacks; the test then finishes or cancels the flow with `signIn`, `cancel` or `fail`.
 */
export class FakeGoogleSignIn implements GoogleSignIn {
  readonly available: boolean;
  readonly idToken: string;
  /** How many times the screen mounted the button (a re-render must not mount again). */
  mountCount = 0;
  /** How many times the screen cleaned the button up (it must do it on disconnect). */
  cleanupCount = 0;
  /** The container Google would render into, so a test can assert where the button lives. */
  container: HTMLElement | null = null;

  private callbacks: {
    readonly onCredential: (credential: GoogleCredential) => void;
    readonly onError: (failure: GoogleSignInFailure) => void;
  } | null = null;

  constructor(options: FakeGoogleSignInOptions = {}) {
    this.available = options.available ?? true;
    this.idToken = options.idToken ?? 'fake-google-id-token';
  }

  mount(
    container: HTMLElement,
    onCredential: (credential: GoogleCredential) => void,
    onError: (failure: GoogleSignInFailure) => void,
  ): Promise<() => void> {
    this.mountCount += 1;
    this.container = container;
    this.callbacks = { onCredential, onError };
    return Promise.resolve(() => {
      this.cleanupCount += 1;
      this.callbacks = null;
    });
  }

  /** Simulates the merchant finishing Google's window with a credential. */
  signIn(idToken: string = this.idToken): void {
    this.callbacks?.onCredential({ idToken });
  }

  /** Simulates closing Google's window without a credential (neutral, not an error). */
  cancel(): void {
    this.callbacks?.onError('cancelled');
  }

  /** Simulates the provider script not loading at all. */
  fail(failure: GoogleSignInFailure = 'script-unavailable'): void {
    this.callbacks?.onError(failure);
  }
}
