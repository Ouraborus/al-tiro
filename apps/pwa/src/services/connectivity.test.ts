import { describe, expect, it } from 'vitest';
import { BrowserConnectivity, ManualConnectivity } from './connectivity';

describe('Connectivity', () => {
  it('BrowserConnectivity follows the online and offline events', () => {
    const connectivity = new BrowserConnectivity(window);
    const seen: boolean[] = [];
    const stop = connectivity.subscribe((online) => seen.push(online));
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
    stop();
    window.dispatchEvent(new Event('offline'));
    expect(seen).toEqual([false, true]);
    expect(typeof connectivity.online).toBe('boolean');
  });

  it('ManualConnectivity only notifies real changes', () => {
    const connectivity = new ManualConnectivity(true);
    const seen: boolean[] = [];
    connectivity.subscribe((online) => seen.push(online));
    connectivity.set(true);
    connectivity.set(false);
    expect(seen).toEqual([false]);
    expect(connectivity.online).toBe(false);
  });
});
