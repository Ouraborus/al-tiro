import { describe, expect, it, vi } from 'vitest';
import { SseClients } from './sse-clients.js';

describe('SseClients', () => {
  it('ends every open stream once and empties the registry', () => {
    const clients = new SseClients();
    const ended: string[] = [];
    clients.add(() => ended.push('a'));
    clients.add(() => ended.push('b'));
    expect(clients.size).toBe(2);

    clients.closeAll();

    expect(ended).toEqual(['a', 'b']);
    expect(clients.size).toBe(0);
    // A second drain must not end a stream twice: `res.end()` after the client is gone is a no-op
    // at best, an error at worst.
    clients.closeAll();
    expect(ended).toEqual(['a', 'b']);
  });

  it('forgets a stream whose request closed before shutdown', () => {
    const clients = new SseClients();
    const ended = vi.fn();
    const unregister = clients.add(ended);

    unregister();
    clients.closeAll();

    expect(ended).not.toHaveBeenCalled();
    expect(clients.size).toBe(0);
  });

  it('tolerates unregistering twice and an empty registry', () => {
    const clients = new SseClients();
    const unregister = clients.add(() => undefined);
    unregister();
    expect(() => unregister()).not.toThrow();
    expect(() => clients.closeAll()).not.toThrow();
  });
});
