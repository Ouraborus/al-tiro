import { normalizeRfc } from './fiscal-identity.js';
import {
  DEFAULT_TIME_ZONE,
  localDate,
  localMidnight,
  type MexicanTimeZone,
} from '../shared/mexican-time-zone.js';

/**
 * When a CFDI can still be cancelled (#126, #120 section 6). Pure rules; the PAC enforces them too,
 * but checking first lets Al Tiro explain the refusal and never start a reissue it cannot finish.
 */

/** `c_RegimenFiscal` of RESICO, Régimen Simplificado de Confianza (personas físicas). */
export const RESICO_REGIME = '626';

/**
 * Last instant a CFDI can be cancelled (art. 29-A CFF): the end of the month the annual return of
 * its fiscal year is due. Personas morales (12-character RFC) file by 31 March, personas físicas by
 * 30 April. The fiscal year and the month end are read in the issuer's time zone (#146).
 */
export function cfdiCancellationDeadline(
  issuedAt: Date,
  issuerRfc: string,
  timeZone: MexicanTimeZone = DEFAULT_TIME_ZONE,
): Date {
  const { year } = localDate(timeZone, issuedAt);
  const isMoral = normalizeRfc(issuerRfc).length === 12;
  // First instant of April (morales) or May (físicas) of the next year, minus one millisecond.
  return new Date(localMidnight(timeZone, year + 1, isMoral ? 3 : 4, 1).getTime() - 1);
}

/** Why a stamped global invoice cannot be cancelled now; `null` when it can. */
export type GlobalCancellationBlock = 'deadline-passed' | 'resico-month-closed';

/**
 * Whether a stamped global invoice can be cancelled at `now`:
 *
 * - **Deadline** (art. 29-A CFF), as in `cfdiCancellationDeadline`.
 * - **RESICO**: a RESICO issuer may cancel a global invoice only within the calendar month it was
 *   issued, in its time zone. The sources disagree: art. 113-G V LISR says the month of issue, RMF
 *   2023 rule 3.13.35 allows until day 17 of the next month, and SAT's 2026 cancellation guide says
 *   the general art. 29-A deadline. We apply the strictest until the advisor answers (#128).
 */
export function globalCancellationBlock(input: {
  readonly stampedAt: Date;
  readonly issuer: { readonly rfc: string; readonly regime: string };
  readonly timeZone: MexicanTimeZone;
  readonly now: Date;
}): GlobalCancellationBlock | null {
  const { stampedAt, issuer, timeZone, now } = input;
  if (now.getTime() > cfdiCancellationDeadline(stampedAt, issuer.rfc, timeZone).getTime()) {
    return 'deadline-passed';
  }
  if (issuer.regime === RESICO_REGIME) {
    const issued = localDate(timeZone, stampedAt);
    const today = localDate(timeZone, now);
    if (issued.year !== today.year || issued.monthIndex !== today.monthIndex) return 'resico-month-closed';
  }
  return null;
}
