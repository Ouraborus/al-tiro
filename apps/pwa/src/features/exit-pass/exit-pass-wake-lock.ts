interface Sentinel {
  release(): Promise<void>;
}

/**
 * Keeps the screen on while the receipt is shown, so it does not dim in the line to the exit
 * (Screen Wake Lock API, where available). The browser drops the lock when the page is hidden;
 * `acquire()` again when it is visible.
 */
export class ScreenWakeLock {
  private sentinel: Sentinel | null = null;
  private wanted = false;

  constructor(private readonly nav: Navigator = navigator) {}

  async acquire(): Promise<void> {
    this.wanted = true;
    const api = (this.nav as Navigator & { wakeLock?: { request(type: 'screen'): Promise<Sentinel> } })
      .wakeLock;
    if (!api || this.sentinel) return;
    try {
      const sentinel = await api.request('screen');
      if (this.wanted) this.sentinel = sentinel;
      else await sentinel.release();
    } catch {
      // Not allowed (battery saver, hidden page): the screen just dims as usual.
    }
  }

  release(): void {
    this.wanted = false;
    void this.sentinel?.release().catch(() => undefined);
    this.sentinel = null;
  }

  /** The browser released it (page hidden): forget it so `acquire()` asks again. */
  forget(): void {
    this.sentinel = null;
  }
}
