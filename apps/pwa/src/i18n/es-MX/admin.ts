/**
 * Admin copy namespace (ADR-0020). Re-exported by `../es-MX.ts`, the single import surface.
 *
 * Written for the person operating the platform: short labels, no shopper data, and every
 * number labelled with the window it covers. Admin is read-only, so no verb invites a change.
 */
export const admin = {
  title: 'Administración',
  heading: 'Administración',
  lede: 'Todas las tiendas y sus números. Esta vista es de solo lectura.',
  loading: 'Cargando la plataforma',
  retry: 'Intentar de nuevo',
  updatedAt: (date: string) => `Actualizado el ${date}`,
  window: (from: string, to: string) => `Del ${from} al ${to}`,
  totals: {
    heading: 'Resumen',
    lede: 'Ventas reales de la plataforma durante el periodo. Los datos de demostración van aparte.',
    stores: 'Tiendas',
    sales: 'Ventas reales',
    transactions: 'Compras',
    checks: 'Revisiones',
    accounts: 'Cuentas',
    accountsLede: 'Quiénes tienen cuenta y con qué rol.',
    demonstration: 'Datos de demostración',
    demonstrationLine: (sales: string, transactions: number, checks: number) =>
      `${sales} en ${transactions === 1 ? '1 compra' : `${transactions} compras`} y ${
        checks === 1 ? '1 revisión' : `${checks} revisiones`
      }.`,
  },
  roles: {
    sellers: 'Vendedores',
    buyers: 'Compradores',
    reviewers: 'Revisores',
    admins: 'Administradores',
  },
  stores: {
    heading: 'Tiendas',
    lede: 'Cada tienda con su dueño y lo que vendió en el periodo.',
    emptyTitle: 'Todavía no hay tiendas',
    emptyBody: 'Cuando un vendedor dé de alta su tienda, aparecerá aquí.',
    owner: 'Dueño',
    noOwner: 'Sin dueño',
    entryCode: 'Código de entrada',
    paymentMode: 'Cobro',
    transactions: 'Compras',
    sales: 'Ventas',
    checks: 'Revisiones',
    differencesLabel: 'Diferencias',
    demoData: 'Datos de demostración',
    live: 'CoDi real',
    simulated: 'Simulado',
    differences: (mismatches: number) =>
      mismatches === 0 ? 'Sin diferencias' : mismatches === 1 ? '1 diferencia' : `${mismatches} diferencias`,
  },
  errors: {
    offline: {
      title: 'Sin conexión',
      body: 'No hay conexión. Vuelve a intentarlo cuando tengas señal.',
    },
    forbidden: {
      title: 'Esta vista es solo para administración',
      body: 'Tu cuenta no tiene permiso para ver la plataforma. Entra con una cuenta de administración.',
    },
    unavailable: {
      title: 'No pudimos cargar la plataforma',
      body: 'Algo falló de nuestro lado. Inténtalo de nuevo; si sigue, copia el código de referencia y escríbenos a soporte.',
    },
  },
} as const;
