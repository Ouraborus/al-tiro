import { describe, expect, it } from 'vitest';
import * as appNamespaces from './es-MX/app';
import * as legalNamespaces from './es-MX/legal';
import * as mcpNamespaces from './es-MX/mcp';
import * as merchantNamespaces from './es-MX/merchant';
import * as adminNamespaces from './es-MX/admin';
import * as shopperNamespaces from './es-MX/shopper';
import * as landingNamespaces from './es-MX/landing';
import * as marketNamespaces from './es-MX/market';
import * as testGuideNamespaces from './es-MX/test-guide';
import * as staffNamespaces from './es-MX/staff';
import { pricing } from './es-MX/pricing';
import { esMX } from './es-MX';

/** The documented top-level namespaces, in journey order (#194). */
const EXPECTED = [
  'app',
  'demoAccounts',
  'errorSystem',
  'pricing',
  'landing',
  'market',
  'testGuide',
  'home',
  'storeEntry',
  'scanner',
  'cart',
  'checkout',
  'exitPass',
  'purchases',
  'staff',
  'access',
  'merchantOnboarding',
  'merchantEntry',
  'merchantPayments',
  'merchantMetrics',
  'merchantProducts',
  'merchantStaff',
  'admin',
  'privacy',
  'mcp',
  'shell',
] as const;

const NAMESPACE_MODULES = [
  appNamespaces,
  { pricing },
  landingNamespaces,
  marketNamespaces,
  testGuideNamespaces,
  shopperNamespaces,
  staffNamespaces,
  merchantNamespaces,
  adminNamespaces,
  legalNamespaces,
  mcpNamespaces,
];

describe('es-MX copy (#194)', () => {
  it('assembles every documented namespace exactly once', () => {
    expect(Object.keys(esMX)).toEqual(EXPECTED);

    // A key exported by two namespace modules would silently overwrite the other in `esMX`; the
    // explicit assembly hides that, so assert the modules own disjoint key sets.
    const keys = NAMESPACE_MODULES.flatMap((module) => Object.keys(module));
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual([...EXPECTED].sort());
  });

  it('has no empty or placeholder copy', () => {
    const leaves: string[] = [];
    const walk = (value: unknown): void => {
      if (typeof value === 'string') return void leaves.push(value);
      if (typeof value === 'function') return; // pluralisation helpers are exercised by screens
      if (value === null || typeof value !== 'object') throw new Error('copy leaf is not a string');
      for (const child of Object.values(value)) walk(child);
    };
    walk(esMX);
    expect(leaves.length).toBeGreaterThan(300);
    for (const leaf of leaves) {
      expect(leaf.trim().length).toBeGreaterThan(0);
      expect(leaf).not.toMatch(/lorem ipsum|TODO|FIXME|\{\{/);
    }
  });
});
