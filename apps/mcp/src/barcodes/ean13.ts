const EAN13_PREFIX = '20';
const COUNTER_DIGITS = 10;
const MAX_COUNTER = 10 ** COUNTER_DIGITS - 1;

/** GS1 mod-10 check digit for the 12 data digits of an EAN-13 code. */
export function checkDigit(first12: string): number {
  if (!/^\d{12}$/.test(first12)) {
    throw new RangeError('EAN-13 requires exactly 12 digits');
  }
  let sum = 0;
  for (let index = 0; index < first12.length; index += 1) {
    const digit = Number(first12[index]);
    sum += digit * (index % 2 === 0 ? 1 : 3);
  }
  return (10 - (sum % 10)) % 10;
}

/** Whether `code` is a 13-digit EAN-13 code with a valid check digit. */
export function isValidEan13(code: string): boolean {
  if (typeof code !== 'string' || !/^\d{13}$/.test(code)) return false;
  return checkDigit(code.slice(0, 12)) === Number(code[12]);
}

/**
 * Issues `count` new EAN-13 codes with the prefix 20 reserved for in-store use, continuing after
 * the highest existing in-store code and skipping any code already in `existing`.
 */
export function issueInStoreCodes(existing: readonly string[], count: number): string[] {
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new RangeError('count must be a non-negative safe integer');
  }

  const existingCodes = new Set(existing);
  let highestCounter = 0;
  for (const code of existing) {
    if (typeof code !== 'string' || !/^20\d{11}$/.test(code)) continue;
    const counter = Number(code.slice(2, 12));
    if (counter > highestCounter) highestCounter = counter;
  }

  const issued: string[] = [];
  let counter = highestCounter + 1;
  while (issued.length < count) {
    if (counter > MAX_COUNTER) {
      throw new RangeError('No more in-store EAN-13 codes available');
    }
    const body = `${EAN13_PREFIX}${String(counter).padStart(COUNTER_DIGITS, '0')}`;
    const code = `${body}${checkDigit(body)}`;
    counter += 1;
    if (existingCodes.has(code)) continue;
    issued.push(code);
  }
  return issued;
}
