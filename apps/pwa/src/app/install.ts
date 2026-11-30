import type { EventBus } from './event-bus';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ readonly outcome: 'accepted' | 'dismissed' }>;
}

type Navigator = globalThis.Navigator & { install?: () => Promise<void> };

export type InstallOutcome = 'installed' | 'dismissed' | 'unavailable';

/**
 * Install entry point (modern-web-guidance "install-web-app"). Uses `navigator.install()` where
 * it exists and the captured `beforeinstallprompt` event otherwise. A screen shows its install
 * button only while `available` is true (the bus announces changes) and calls `install()`
 * straight from the click handler, so the browser sees the user's gesture. Browsers with
 * neither mechanism keep their own install menu; no button is shown there.
 */
export class InstallController {
  private deferred: BeforeInstallPromptEvent | null = null;
  private readonly supportsWebInstall: boolean;

  constructor(
    private readonly win: Window,
    private readonly bus: EventBus,
  ) {
    this.supportsWebInstall = typeof (win.navigator as Navigator).install === 'function';
    win.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.deferred = event as BeforeInstallPromptEvent;
      this.announce();
    });
    win.addEventListener('appinstalled', () => {
      this.deferred = null;
      this.announce();
    });
  }

  get available(): boolean {
    return !this.isStandalone() && (this.supportsWebInstall || this.deferred !== null);
  }

  async install(): Promise<InstallOutcome> {
    try {
      if (this.supportsWebInstall) {
        await (this.win.navigator as Navigator).install?.();
        return 'installed';
      }
      const prompt = this.deferred;
      if (!prompt) return 'unavailable';
      // The event is single-use: drop it before waiting for the answer.
      this.deferred = null;
      this.announce();
      await prompt.prompt();
      const { outcome } = await prompt.userChoice;
      return outcome === 'accepted' ? 'installed' : 'dismissed';
    } catch {
      return 'dismissed';
    }
  }

  private isStandalone(): boolean {
    return this.win.matchMedia?.('(display-mode: standalone)').matches ?? false;
  }

  private announce(): void {
    this.bus.emit('install-availability-changed', { available: this.available });
  }
}
