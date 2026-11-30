import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

describe('loadConfig', () => {
  it('defaults to port 3000 and fake adapters', () => {
    expect(loadConfig({})).toEqual({ port: 3000, adapters: 'fake' });
  });

  it('reads PORT and ADAPTERS', () => {
    expect(loadConfig({ PORT: '8080', ADAPTERS: 'sandbox' })).toEqual({ port: 8080, adapters: 'sandbox' });
  });

  it.each(['-1', '70000', 'abc', '3.5'])('rejects invalid PORT %s', (port) => {
    expect(() => loadConfig({ PORT: port })).toThrow(/Invalid PORT/);
  });

  it('rejects unknown adapter modes', () => {
    expect(() => loadConfig({ ADAPTERS: 'mock' })).toThrow(/Invalid ADAPTERS/);
  });
});
