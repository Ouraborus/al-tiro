import { MexicanTimeZoneDto } from '@al-tiro/contracts';
import { MEXICAN_TIME_ZONES } from '@al-tiro/domain';
import { describe, expect, it } from 'vitest';

/** The HTTP contract copies the domain's zone list (contracts depend only on zod): keep them equal (#146). */
describe('time zones: contract and domain agree', () => {
  it('accepts exactly the domain zones', () => {
    expect([...MexicanTimeZoneDto.options].sort()).toEqual([...MEXICAN_TIME_ZONES].sort());
  });
});
