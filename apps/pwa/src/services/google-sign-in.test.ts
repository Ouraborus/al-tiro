import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { FakeGoogleSignIn, GoogleIdentitySignIn } from './google-sign-in';

const CLIENT_ID = '1234567890-abc.apps.googleusercontent.com';
const FAKE_TOKEN = 'fake-google-id-token';

interface GsisStub {
  readonly gsis: GoogleGsi;
  readonly initialize: Mock<GoogleGsi['accounts']['id']['initialize']>;
  readonly renderButton: Mock<GoogleGsi['accounts']['id']['renderButton']>;
}

/** A stand-in for `window.google` after the real GIS script has run. */
const stubGsis = (): GsisStub => {
  const initialize = vi.fn<GoogleGsi['accounts']['id']['initialize']>();
  const renderButton = vi.fn<GoogleGsi['accounts']['id']['renderButton']>();
  const cancel = vi.fn<GoogleGsi['accounts']['id']['cancel']>();
  const disableAutoSelect = vi.fn<GoogleGsi['accounts']['id']['disableAutoSelect']>();
  const gsis: GoogleGsi = { accounts: { id: { initialize, renderButton, cancel, disableAutoSelect } } };
  return { gsis, initialize, renderButton };
};

const mount = async (
  options: {
    readonly loadScript?: (doc: Document) => Promise<GoogleGsi>;
    readonly clientId?: string;
    /** Defaults to a container appended to the document. */
    readonly attach?: boolean;
  } = {},
): Promise<{
  readonly container: HTMLElement;
  readonly cleanup: () => void;
  readonly onCredential: ReturnType<typeof vi.fn>;
  readonly onError: ReturnType<typeof vi.fn>;
}> => {
  const container = document.createElement('div');
  if (options.attach !== false) document.body.append(container);
  const onCredential = vi.fn();
  const onError = vi.fn();
  const adapter = new GoogleIdentitySignIn({
    clientId: options.clientId ?? CLIENT_ID,
    ...(options.loadScript ? { loadScript: options.loadScript } : {}),
  });
  const cleanup = await adapter.mount(container, onCredential, onError);
  return { container, cleanup, onCredential, onError };
};

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('GoogleIdentitySignIn', () => {
  it('is unavailable without a client id and never loads the provider', async () => {
    const loadScript = vi.fn(() => Promise.resolve(stubGsis().gsis));
    const adapter = new GoogleIdentitySignIn({ clientId: '   ', loadScript });
    expect(adapter.available).toBe(false);

    const cleanup = await adapter.mount(document.createElement('div'), vi.fn(), vi.fn());

    expect(loadScript).not.toHaveBeenCalled();
    cleanup();
  });

  it('initialises the client id and renders Google’s official button', async () => {
    const { gsis, initialize, renderButton } = stubGsis();
    const { container } = await mount({ loadScript: () => Promise.resolve(gsis) });

    expect(initialize).toHaveBeenCalledTimes(1);
    expect(initialize.mock.calls[0]?.[0]).toMatchObject({ client_id: CLIENT_ID });
    expect(typeof initialize.mock.calls[0]?.[0]?.callback).toBe('function');
    expect(renderButton).toHaveBeenCalledTimes(1);
    expect(renderButton.mock.calls[0]?.[0]).toBe(container);
    expect(renderButton.mock.calls[0]?.[1]).toMatchObject({
      type: 'standard',
      theme: 'outline',
      size: 'large',
      shape: 'pill',
      text: 'continue_with',
      locale: 'es',
      logo_alignment: 'left',
      width: 320,
    });
  });

  it('uses Google’s dark button when the page is in dark mode', async () => {
    const { gsis, renderButton } = stubGsis();
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);

    await mount({ loadScript: () => Promise.resolve(gsis) });

    expect(renderButton.mock.calls[0]?.[1]).toMatchObject({ theme: 'filled_black' });
  });

  it('forwards the ID token untouched', async () => {
    const { gsis, initialize } = stubGsis();
    const { onCredential, onError } = await mount({ loadScript: () => Promise.resolve(gsis) });

    initialize.mock.calls[0]?.[0]?.callback({ credential: 'google-id-token' });

    expect(onCredential).toHaveBeenCalledWith({ idToken: 'google-id-token' });
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports a script that cannot load and keeps the screen usable', async () => {
    const { onError, cleanup } = await mount({
      loadScript: () => Promise.reject(new Error('blocked by an extension')),
    });

    expect(onError).toHaveBeenCalledWith('script-unavailable');
    // Nothing was mounted, so the cleanup is a safe no-op.
    expect(cleanup).not.toThrow();
  });

  it('does not mount into a container that left the screen while loading', async () => {
    const { gsis, renderButton } = stubGsis();
    const { container } = await mount({ loadScript: () => Promise.resolve(gsis), attach: false });

    expect(container.childElementCount).toBe(0);
    expect(renderButton).not.toHaveBeenCalled();
  });

  it('treats the Google window closing without a credential as a neutral cancellation', async () => {
    vi.useFakeTimers();
    const { gsis, renderButton } = stubGsis();
    const { onCredential, onError } = await mount({ loadScript: () => Promise.resolve(gsis) });

    // The merchant presses Google's button; the window loses and then regains focus.
    renderButton.mock.calls[0]?.[1]?.click_listener?.();
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(1_500);

    expect(onError).toHaveBeenCalledWith('cancelled');
    expect(onCredential).not.toHaveBeenCalled();
  });

  it('does not call it cancelled when the credential arrives after focus comes back', async () => {
    vi.useFakeTimers();
    const { gsis, initialize, renderButton } = stubGsis();
    const { onCredential, onError } = await mount({ loadScript: () => Promise.resolve(gsis) });

    renderButton.mock.calls[0]?.[1]?.click_listener?.();
    window.dispatchEvent(new Event('focus'));
    initialize.mock.calls[0]?.[0]?.callback({ credential: 'google-id-token' });
    await vi.advanceTimersByTimeAsync(1_500);

    expect(onCredential).toHaveBeenCalledWith({ idToken: 'google-id-token' });
    expect(onError).not.toHaveBeenCalled();
  });

  it('removes Google’s button and its listener on cleanup', async () => {
    vi.useFakeTimers();
    const { gsis, renderButton } = stubGsis();
    const { container, cleanup, onError } = await mount({ loadScript: () => Promise.resolve(gsis) });

    renderButton.mock.calls[0]?.[1]?.click_listener?.();
    cleanup();
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(2_000);

    expect(container.childElementCount).toBe(0);
    expect(onError).not.toHaveBeenCalled();
  });
});

describe('FakeGoogleSignIn', () => {
  it('lets a test drive the whole flow with the port callbacks', async () => {
    const fake = new FakeGoogleSignIn();
    const container = document.createElement('div');
    const onCredential = vi.fn();
    const onError = vi.fn();

    const cleanup = await fake.mount(container, onCredential, onError);

    expect(fake.available).toBe(true);
    expect(fake.mountCount).toBe(1);
    expect(fake.container).toBe(container);

    fake.signIn();
    expect(onCredential).toHaveBeenCalledWith({ idToken: FAKE_TOKEN });

    fake.cancel();
    expect(onError).toHaveBeenCalledWith('cancelled');

    fake.fail();
    expect(onError).toHaveBeenLastCalledWith('script-unavailable');

    cleanup();
    expect(fake.cleanupCount).toBe(1);
    // After cleanup the provider cannot call the gone screen.
    fake.signIn();
    expect(onCredential).toHaveBeenCalledTimes(1);
  });

  it('can be unavailable or scripted with another token', async () => {
    const unavailable = new FakeGoogleSignIn({ available: false });
    expect(unavailable.available).toBe(false);

    const scripted = new FakeGoogleSignIn({ available: true, idToken: 'other-token' });
    const onCredential = vi.fn();
    await scripted.mount(document.createElement('div'), onCredential, vi.fn());
    scripted.signIn();
    expect(onCredential).toHaveBeenCalledWith({ idToken: 'other-token' });
  });
});
