/** `prompt`: the browser will ask. `unsupported`: no camera, no API, or not a secure context. */
export type CameraAccess = 'granted' | 'denied' | 'prompt' | 'unsupported';

/**
 * Port: access to the rear camera for scanning. Screens explain why before calling `request()`
 * (modern-web-guidance "privacy": context before powerful permissions).
 */
export interface CameraPermission {
  /** Current state without prompting. */
  status(): Promise<CameraAccess>;
  /** Shows the browser prompt if needed, then releases the camera at once. */
  request(): Promise<CameraAccess>;
}

/** Adapter: Permissions API + `getUserMedia`. */
export class BrowserCameraPermission implements CameraPermission {
  constructor(private readonly nav: Navigator) {}

  async status(): Promise<CameraAccess> {
    if (typeof this.nav.mediaDevices?.getUserMedia !== 'function') return 'unsupported';
    try {
      const { state } = await this.nav.permissions.query({ name: 'camera' as PermissionName });
      return state;
    } catch {
      // Firefox and older Safari cannot query the camera permission: assume the browser will ask.
      return 'prompt';
    }
  }

  async request(): Promise<CameraAccess> {
    if (typeof this.nav.mediaDevices?.getUserMedia !== 'function') return 'unsupported';
    try {
      const stream = await this.nav.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      for (const track of stream.getTracks()) track.stop();
      return 'granted';
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      return name === 'NotFoundError' || name === 'OverconstrainedError' ? 'unsupported' : 'denied';
    }
  }
}

/** Adapter: scripted answers, for tests and demos. */
export class FakeCameraPermission implements CameraPermission {
  requests = 0;

  constructor(
    public access: CameraAccess = 'prompt',
    /** What the shopper answers when asked. */
    private readonly answer: 'granted' | 'denied' = 'granted',
  ) {}

  async status(): Promise<CameraAccess> {
    return this.access;
  }

  async request(): Promise<CameraAccess> {
    this.requests += 1;
    if (this.access === 'prompt') this.access = this.answer;
    return this.access;
  }
}
