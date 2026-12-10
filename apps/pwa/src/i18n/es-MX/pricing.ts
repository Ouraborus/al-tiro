/**
 * The priced basket, shared by every screen that shows what the shopper owes (#330, ADR-0024):
 * the cart, `/pagar`, the receipt and the staff verification screen. The store's prices are real,
 * and the deployment may take a discount off them, so the three rows always say the same thing:
 * what the goods are worth, why the charge is smaller and what is actually charged.
 *
 * es-MX, "tú"; the glossary asks for carrito, cobro and comprobante de compra.
 */
export const pricing = {
  /** Σ line totals: the store's real prices. */
  subtotal: 'Subtotal',
  /** The amount the payment request will charge, before paying. */
  totalToPay: 'Total a pagar',
  /** The amount that was actually paid, on a receipt. */
  paid: 'Pagado',
  discount: {
    /** The demo deployment's discount (ADR-0024): real prices, one tiny real charge. */
    demo: 'Descuento de demostración',
    /**
     * Why the total is smaller than the real prices. `amount` is already formatted
     * (for example `$0.01`), so the sentence reads exactly what the shopper is charged.
     */
    demoHint: (amount: string) =>
      `Precios reales de la tienda. En esta demostración solo cobramos ${amount}.`,
  },
} as const;
