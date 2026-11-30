import { describe, expect, it } from 'vitest';
import { compileRoute } from './route-pattern';

describe('compileRoute', () => {
  it('matches literal and parameter segments, ignoring a trailing slash', () => {
    const route = compileRoute('/s/:storeCode');
    expect(route.match('/s/demo')).toEqual({ storeCode: 'demo' });
    expect(route.match('/s/demo/')).toEqual({ storeCode: 'demo' });
    expect(route.match('/s/caf%C3%A9')).toEqual({ storeCode: 'café' });
    expect(route.match('/s')).toBeNull();
    expect(route.match('/s/demo/extra')).toBeNull();
    expect(compileRoute('/').match('/')).toEqual({});
    expect(compileRoute('/carrito').match('/carrito')).toEqual({});
  });

  it('treats regex characters in literals as text and keeps malformed escapes', () => {
    expect(compileRoute('/a.b').match('/axb')).toBeNull();
    expect(compileRoute('/x/:id').match('/x/%E0%A4%A')).toEqual({ id: '%E0%A4%A' });
  });

  it('rejects invalid patterns', () => {
    expect(() => compileRoute('carrito')).toThrow();
    expect(() => compileRoute('/x/:bad-name')).toThrow();
  });
});
