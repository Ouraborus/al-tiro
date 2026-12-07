import { Money } from '@al-tiro/domain';

/**
 * Inputs, derivations and parsing of the impact calculator (`/impacto`, #24).
 *
 * The arithmetic is pure: no DOM, no clock, no formatting. Every default is the same number used
 * in `docs/IMPACT.md`, and a unit test pins the two together. Money is always an integer number of
 * centavos inside `Money`; minutes and ratios are plain numbers because they are not money.
 *
 * Anything the merchant can change is an input. Everything else here is a documented constant:
 * the operating days per month, the chain scale and the load factor that turns the minimum wage
 * into a loaded staff minute are assumptions from `docs/IMPACT.md` §3.
 */

/** The three scenarios of `docs/IMPACT.md` §3, in increasing order of minutes freed. */
export type Scenario = 'conservative' | 'base' | 'aggressive';

export const SCENARIOS: readonly Scenario[] = ['conservative', 'base', 'aggressive'];

/** Minutes freed per basket, in tenths of a minute: 0.4, 0.9 and 1.4. */
export const SCENARIO_MINUTES_TENTHS: Readonly<Record<Scenario, number>> = {
  conservative: 4,
  base: 9,
  aggressive: 14,
};

/**
 * Tiendas 3B stores at 31 December 2025 (public: 4Q25 earnings release). It is offered as a
 * preset only: Al Tiro has no relationship with Tiendas 3B.
 */
export const CHAIN_STORES = 3_346;

/** Days of operation per month. A simplifying assumption, not a measured calendar. */
export const OPERATING_DAYS_PER_MONTH = 30;

/** One staff shift, in minutes. Used only to read the freed hours, never as an input. */
export const MINUTES_PER_SHIFT = 480;

/** Minutes in an hour, for the hours-freed reading. */
const MINUTES_PER_HOUR = 60;

const MAX_MINUTES_TENTHS = 60; // 6 minutes per basket
const MAX_BASKETS_PER_DAY = 10_000;
const MAX_STORES = 10_000;
const MAX_LOADED_MINUTE_CENTAVOS = 500; // MXN 5.00 per minute
const MAX_SUBSCRIPTION_CENTAVOS = 1_000_000; // MXN 10,000.00 per store per month

/**
 * MXN 0.98 per staff minute: the 2026 general minimum wage (MXN 315.04 a day, Conasami) divided
 * by 480 minutes, times an assumed 1.5 load factor for IMSS, benefits and holidays. The exact
 * figure is MXN 0.9845; the calculator works in centavos and uses 0.98, which understates the
 * value by about 0.5% instead of inflating it.
 */
export const DEFAULT_LOADED_MINUTE = Money.of(98);

/** MXN 499 per store per month: the "Sucursal" price in `docs/BUSINESS_MODEL.md`, an assumption. */
export const DEFAULT_SUBSCRIPTION = Money.of(49_900);

export interface ImpactInputs {
  /** Stores in the chain the merchant is sizing. Minimum 1, maximum 10,000. */
  readonly stores: number;
  /** Baskets per store per day. 675 is the public 3B average, derived below. */
  readonly basketsPerDay: number;
  /** Staff minutes freed per basket, in tenths of a minute (9 = 0.9 minutes). */
  readonly minutesTenths: number;
  /** Loaded staff cost per minute, in centavos of MXN. */
  readonly loadedMinute: Money;
  /** Al Tiro subscription per store per month, in centavos of MXN. */
  readonly subscription: Money;
}

/**
 * 675 baskets per store per day: 825 million transactions / 3,346 stores / 365 days = 675.5,
 * rounded down. This is deliberately conservative: the 3,346 is the year-end store count, so the
 * stores that opened during 2025 count for a full denominator although they sold for fewer days.
 */
export const DEFAULT_INPUTS: ImpactInputs = {
  stores: 1,
  basketsPerDay: 675,
  minutesTenths: SCENARIO_MINUTES_TENTHS.base,
  loadedMinute: DEFAULT_LOADED_MINUTE,
  subscription: DEFAULT_SUBSCRIPTION,
};

export interface ImpactResult {
  /** Minutes of cashier work freed per store per day (may be fractional). */
  readonly minutesPerStorePerDay: number;
  readonly hoursPerStorePerDay: number;
  /** Hours freed across every store in the chain per day. */
  readonly hoursChainPerDay: number;
  /** Value of the freed minutes, rounded half-up to the centavo. */
  readonly valuePerStorePerDay: Money;
  readonly valuePerStorePerMonth: Money;
  /** `null` when the chain total would exceed the Money range (extreme inputs only). */
  readonly valueChainPerMonth: Money | null;
  readonly subscriptionChainPerMonth: Money;
  /** Subscription ÷ value, as a fraction (0.028 = 2.8%). `null` when there is no value. */
  readonly subscriptionShare: number | null;
  /** Hours of staff time the monthly subscription buys. `null` when a minute costs nothing. */
  readonly paybackHours: number | null;
  /** Freed hours expressed in 480-minute shifts per store per day. */
  readonly shiftsPerStorePerDay: number;
}

/**
 * The whole model. Monthly value is the daily value times 30, never a second rounding of the
 * monthly total, so the reading and the document agree to the centavo. Chain totals multiply the
 * per-store result, and a chain value that cannot be represented as `Money` becomes `null`
 * instead of throwing or silently wrapping.
 */
export function computeImpact(inputs: ImpactInputs): ImpactResult {
  const minutesPerStorePerDay = (inputs.basketsPerDay * inputs.minutesTenths) / 10;
  const hoursPerStorePerDay = minutesPerStorePerDay / MINUTES_PER_HOUR;
  const valuePerStorePerDay = inputs.loadedMinute.scale(
    inputs.basketsPerDay * inputs.minutesTenths,
    10,
    'half-up',
  );
  const valuePerStorePerMonth = valuePerStorePerDay.times(OPERATING_DAYS_PER_MONTH);
  const chainValue = Money.fromCentavos(valuePerStorePerMonth.centavos * inputs.stores);
  const costPerHour = inputs.loadedMinute.times(MINUTES_PER_HOUR);

  return {
    minutesPerStorePerDay,
    hoursPerStorePerDay,
    hoursChainPerDay: hoursPerStorePerDay * inputs.stores,
    valuePerStorePerDay,
    valuePerStorePerMonth,
    valueChainPerMonth: chainValue.ok ? chainValue.value : null,
    subscriptionChainPerMonth: inputs.subscription.times(inputs.stores),
    subscriptionShare: valuePerStorePerMonth.isZero()
      ? null
      : inputs.subscription.centavos / valuePerStorePerMonth.centavos,
    paybackHours: costPerHour.isZero() ? null : inputs.subscription.centavos / costPerHour.centavos,
    shiftsPerStorePerDay: minutesPerStorePerDay / MINUTES_PER_SHIFT,
  };
}

/** Which documented scenario `minutesTenths` matches, or `null` for a custom value. */
export function scenarioFor(minutesTenths: number): Scenario | null {
  const match = SCENARIOS.find((scenario) => SCENARIO_MINUTES_TENTHS[scenario] === minutesTenths);
  return match ?? null;
}

/** A preset as an input change: only the minutes move, every other assumption stays. */
export function withScenario(inputs: ImpactInputs, scenario: Scenario): ImpactInputs {
  return { ...inputs, minutesTenths: SCENARIO_MINUTES_TENTHS[scenario] };
}

/**
 * Whole number from a text field inside `[min, max]`. `null` means "not a valid number or out of
 * range", never "zero": the screen shows the limit in the hint and keeps the last valid value.
 */
export function parseWhole(text: string, min: number, max: number): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < min || value > max) return null;
  return value;
}

/** Tenths of a minute from a text field such as `0.9`, `0,9` or `1` (one decimal at most). */
export function parseTenths(text: string, maxTenths = MAX_MINUTES_TENTHS): number | null {
  const trimmed = text.trim().replace(',', '.');
  if (!/^\d+(?:\.\d)?$/.test(trimmed)) return null;
  const tenths = Math.round(Number(trimmed) * 10);
  if (!Number.isSafeInteger(tenths) || tenths < 0 || tenths > maxTenths) return null;
  return tenths;
}

/** MXN amount from a text field, capped so a typo cannot break the arithmetic. `null` on error. */
export function parseMoneyInput(text: string, maxCentavos: number): Money | null {
  const parsed = Money.parseDecimal(text.trim().replace(',', '.'));
  if (!parsed.ok) return null;
  if (parsed.value.centavos > maxCentavos) return null;
  return parsed.value;
}

/** The load-cost field: MXN per minute, from `0` to `MXN 5.00`. */
export function parseLoadedMinute(text: string): Money | null {
  return parseMoneyInput(text, MAX_LOADED_MINUTE_CENTAVOS);
}

/** The subscription field: MXN per store per month, from `0` to `MXN 10,000.00`. */
export function parseSubscription(text: string): Money | null {
  return parseMoneyInput(text, MAX_SUBSCRIPTION_CENTAVOS);
}

/** The store-count field: 1 to 10,000 stores. */
export function parseStores(text: string): number | null {
  return parseWhole(text, 1, MAX_STORES);
}

/** The baskets field: 0 to 10,000 baskets per store per day. */
export function parseBaskets(text: string): number | null {
  return parseWhole(text, 0, MAX_BASKETS_PER_DAY);
}

/** The minutes-per-basket field: tenths of a minute, from 0 to 6 minutes. */
export function parseMinutes(text: string): number | null {
  return parseTenths(text);
}
