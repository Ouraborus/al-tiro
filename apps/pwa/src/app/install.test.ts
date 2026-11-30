import { describe, expect, it, vi } from 'vitest';
import { EventBus } from './event-bus';
import { InstallController } from './install';

const promptEvent = (outcome: 'accepted' | 'dismissed') => {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: string }>;
  };
  event.prompt = vi.fn(() => Promise.resolve());
  event.userChoice = Promise.resolve({ outcome });
  return event;
};

const fakeWindow = (install?: () => Promise<void>) => {
  const target = new EventTarget() as EventTarget & {
    navigator: object;
    matchMedia: (q: string) => { matches: boolean };
  };
  target.navigator = install ? { install } : {};
  target.matchMedia = () => ({ matches: false });
  return target as unknown as Window;
};

describe('InstallController', () => {
  it('is unavailable until the browser offers installation', async () => {
    const bus = new EventBus();
    const controller = new InstallController(fakeWindow(), bus);
    expect(controller.available).toBe(false);
    expect(await controller.install()).toBe('unavailable');
  });

  it('uses the captured beforeinstallprompt event once', async () => {
    const win = fakeWindow();
    const bus = new EventBus();
    const seen: boolean[] = [];
    bus.on('install-availability-changed', ({ available }) => seen.push(available));
    const controller = new InstallController(win, bus);

    const event = promptEvent('accepted');
    win.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(controller.available).toBe(true);
    expect(await controller.install()).toBe('installed');
    expect(controller.available).toBe(false);
    expect(seen).toEqual([true, false]);

    win.dispatchEvent(promptEvent('dismissed'));
    expect(await controller.install()).toBe('dismissed');
  });

  it('prefers navigator.install() and reports a cancelled install', async () => {
    const install = vi.fn(() => Promise.resolve());
    const controller = new InstallController(fakeWindow(install), new EventBus());
    expect(controller.available).toBe(true);
    expect(await controller.install()).toBe('installed');
    install.mockRejectedValueOnce(new DOMException('no', 'AbortError'));
    expect(await controller.install()).toBe('dismissed');
  });

  it('hides the button inside the installed app', () => {
    const win = fakeWindow(() => Promise.resolve());
    (win as unknown as { matchMedia: () => { matches: boolean } }).matchMedia = () => ({ matches: true });
    expect(new InstallController(win, new EventBus()).available).toBe(false);
  });
});
