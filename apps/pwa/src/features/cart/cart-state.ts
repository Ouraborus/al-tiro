import type { CartDto, CartLineDto } from '@al-tiro/contracts';

/** Why paying is not possible right now, or null when it is. */
export type PayBlock = 'empty' | 'locked' | 'offline' | 'pending' | null;

/**
 * Paying needs a live connection and the whole cart on the server: scans made without signal
 * must arrive first, or the shopper would pay less than they carry.
 */
export function payBlock(cart: CartDto, online: boolean, pendingScans: number): PayBlock {
  if (cart.lines.length === 0 && pendingScans === 0) return 'empty';
  if (cart.status === 'locked') return 'locked';
  if (!online) return 'offline';
  if (pendingScans > 0) return 'pending';
  return null;
}

/**
 * Prices a locally edited basket the way the deployment prices it (#330): a demo discount keeps
 * the charged amount fixed, so an added line moves the subtotal and the discount, never the amount
 * to pay. With no discounts the payable amount is the total.
 */
const reprice = (cart: CartDto, totalCentavos: number): Pick<CartDto, 'discounts' | 'payableCentavos'> => {
  const first = cart.discounts[0];
  if (first === undefined) return { discounts: [], payableCentavos: totalCentavos };
  const discountTotal = cart.discounts.reduce((sum, discount) => sum + discount.amountCentavos, 0);
  const charged = Math.max(cart.totalCentavos - discountTotal, 0);
  if (totalCentavos <= charged) return { discounts: [], payableCentavos: totalCentavos };
  return {
    discounts: [{ code: first.code, amountCentavos: totalCentavos - charged }],
    payableCentavos: charged,
  };
};

const recount = (cart: CartDto, lines: CartLineDto[]): CartDto => {
  const totalCentavos = lines.reduce((total, line) => total + line.totalCentavos, 0);
  return {
    ...cart,
    lines,
    itemCount: lines.reduce((count, line) => count + (line.kind === 'unit' ? line.quantity : 1), 0),
    totalCentavos,
    ...reprice(cart, totalCentavos),
  };
};

/** The cart as it will be once a quantity change is saved (shown at once, confirmed later). */
export function withQuantity(cart: CartDto, lineKey: string, quantity: number): CartDto {
  return recount(
    cart,
    cart.lines.map((line) =>
      line.key === lineKey && line.kind === 'unit'
        ? { ...line, quantity, totalCentavos: line.unitPriceCentavos * quantity }
        : line,
    ),
  );
}

/** The cart without a line (shown at once while the removal can still be undone). */
export function withoutLine(cart: CartDto, lineKey: string): CartDto {
  return recount(
    cart,
    cart.lines.filter((line) => line.key !== lineKey),
  );
}

const kilograms = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 3 });

/** `745` → `745 g`; `1250` → `1.25 kg`. */
export function formatWeight(grams: number): string {
  return grams < 1_000 ? `${grams} g` : `${kilograms.format(grams / 1_000)} kg`;
}
