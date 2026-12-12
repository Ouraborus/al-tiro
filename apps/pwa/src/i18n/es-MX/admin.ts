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
    /** Live stores' simulated payments (#397): exposed, never added to the real figure. */
    simulated: 'Pagos simulados',
    simulatedLine: (sales: string, transactions: number) =>
      `${sales} en ${transactions === 1 ? '1 compra' : `${transactions} compras`} simuladas. No cuentan como ventas reales.`,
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
    /** An archived store (#385): out of the directory, its QR opens nothing, history stays. */
    archived: 'Archivada',
    archivedOn: (date: string) => `Archivada el ${date}`,
    archive: 'Archivar tienda',
    archiveLabel: (name: string) => `Archivar ${name}`,
  },
  /** The admin's one write (#385): archiving a test, duplicate or abandoned store. */
  archive: {
    title: (name: string) => `¿Archivar ${name}?`,
    body: 'Sale del directorio y su QR de entrada deja de abrir la tienda. Si tiene una cuenta de pey conectada, se desconecta y se borran sus llaves. Las compras y los comprobantes se conservan.',
    reason: 'Motivo',
    reasonHint: 'Queda guardado con la tienda. Por ejemplo: tienda de prueba del equipo.',
    reasonError: 'Escribe el motivo, de 3 a 200 caracteres.',
    confirm: 'Archivar tienda',
    cancel: 'Cancelar',
    done: (name: string) => `Archivaste ${name}.`,
    failed: 'No pudimos archivar la tienda. Revisa tu conexión e inténtalo de nuevo.',
  },
  /**
   * The account directory under the overview (#344): who works where, for support. Read-only, so
   * no label invites a change; the filter is the only control.
   */
  accounts: {
    /** Accessible name of the `<search>` landmark; the visible label names what it matches. */
    searchLabel: 'Filtrar cuentas',
    filterLabel: 'Filtrar por nombre o correo',
    /** What the filter currently shows. Zero matches says so instead of "Mostrando 0…". */
    filterStatus: (sellers: number, reviewers: number) => {
      if (sellers === 0 && reviewers === 0) return 'Ninguna cuenta coincide con la búsqueda.';
      const sellerText = sellers === 1 ? '1 vendedor' : `${sellers} vendedores`;
      const reviewerText = reviewers === 1 ? '1 revisor' : `${reviewers} revisores`;
      if (sellers === 0) return `Mostrando ${reviewerText}.`;
      if (reviewers === 0) return `Mostrando ${sellerText}.`;
      return `Mostrando ${sellerText} y ${reviewerText}.`;
    },
    sellers: {
      heading: 'Vendedores y tiendas',
      lede: 'Cada vendedor con las tiendas que administra.',
      createdAt: (date: string) => `Cuenta creada el ${date}`,
      storesLabel: 'Tiendas',
      noStores: 'Sin tiendas',
      suspended: 'Suspendida',
      buyers: (count: number) =>
        count === 1 ? '1 comprador registrado' : `${count} compradores registrados`,
      emptyTitle: 'Todavía no hay vendedores',
      emptyBody: 'Cuando alguien abra una cuenta de vendedor, aparecerá aquí.',
      noMatch: 'Ningún vendedor coincide con la búsqueda.',
    },
    reviewers: {
      heading: 'Revisores',
      lede: 'Cada revisor con el vendedor que lo creó y las tiendas donde puede verificar.',
      employer: 'Vendedor',
      noEmployer: 'Sin vendedor',
      storesLabel: 'Tiendas asignadas',
      noStores: 'Sin tiendas asignadas',
      disabled: 'Sin acceso',
      emptyTitle: 'Todavía no hay revisores',
      emptyBody: 'Cuando un vendedor cree un revisor, aparecerá aquí.',
      noMatch: 'Ningún revisor coincide con la búsqueda.',
    },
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
