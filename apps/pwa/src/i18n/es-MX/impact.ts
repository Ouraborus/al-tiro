/**
 * Impact calculator copy (`/impacto`, #24). Re-exported by `../es-MX.ts`, the single import
 * surface. Every number the page shows is produced by `impact-calculator-state.ts` from these
 * labelled assumptions; no figure is typed as copy.
 */
export const impact = {
  title: 'Tu impacto en números',
  lede: 'Una estimación con los supuestos a la vista. Cambia las tiendas y mira cuánto cambia el resultado.',
  scenario: {
    legend: 'Escenario',
    hint: 'Cambia los minutos que libera cada compra. Puedes ajustar el valor exacto en los supuestos.',
    options: {
      conservative: 'Conservador',
      base: 'Base',
      aggressive: 'Agresivo',
    },
  },
  result: {
    title: 'El resultado',
    perStore: 'Una tienda',
    hoursLabel: 'Horas de personal liberadas al día',
    valueLabel: 'Valor del tiempo de personal al mes',
    chainTitle: (stores: string) => `En ${stores} tiendas`,
    chainHoursLabel: 'Horas liberadas al día en la cadena',
    chainValueLabel: 'Valor del tiempo de personal al mes en la cadena',
    chainOverflow: 'La cadena supera el rango de esta calculadora. Baja las tiendas o los minutos.',
    subscriptionTitle: 'La mensualidad',
    subscriptionLabel: 'Mensualidad de Al Tiro por tienda',
    subscriptionDetail: (price: string, percent: string) =>
      `Cuesta ${price} y equivale a ${percent} del valor del tiempo de personal.`,
    payback: (hours: string) => `Se paga con las primeras ${hours} horas de personal del mes.`,
    noPayback: 'Sin mensualidad no hay punto de equilibrio que calcular.',
    noValue: 'Con estos supuestos no hay valor que comparar.',
    shiftReading: (shifts: string) => `Equivale a ${shifts} turnos de 8 horas al día.`,
  },
  reading: {
    title: 'Cómo leerlo',
    body: (hours: string, percent: string) =>
      `Cada tienda libera cerca de ${hours} horas de caja al día. La mensualidad cuesta ${percent} de ese valor: no es un ingreso extra, es tiempo de personal que se puede dedicar a otra cosa.`,
  },
  inputs: {
    title: 'Los supuestos',
    intro:
      'Cada dato dice de dónde sale. Los valores por defecto son los del caso de impacto y puedes cambiarlos para probar tu propia tienda.',
    stores: {
      label: 'Tiendas',
      hint: 'Usa 3,346 para la escala pública de Tiendas 3B al cierre de 2025. Es un dato de tamaño, no una relación con la cadena.',
      presetOne: '1 tienda',
      presetChain: '3,346 tiendas',
      error: 'Escribe un número de tiendas entre 1 y 10,000.',
    },
    baskets: {
      label: 'Compras por tienda al día',
      hint: '675 sale de 825 millones de compras en 2025 entre 3,346 tiendas y 365 días. El cierre de año hace que el promedio por tienda sea algo mayor, así que el dato es conservador.',
      error: 'Escribe un número de compras entre 0 y 10,000.',
    },
    minutes: {
      label: 'Minutos de caja liberados por compra',
      hint: '0.9 es el escenario base del caso de impacto. No se midió en tienda: es el supuesto que hay que instrumentar primero.',
      error: 'Escribe los minutos con un decimal, entre 0 y 6.',
    },
    loadedMinute: {
      label: 'Costo por minuto de personal ($)',
      hint: '$0.98 son los $315.04 del salario mínimo 2026 entre 480 minutos, por 1.5 de cargas sociales. El 1.5 es un supuesto; el salario es público.',
      error: 'Escribe un monto entre 0.00 y 5.00.',
    },
    subscription: {
      label: 'Mensualidad por tienda ($)',
      hint: '$499.00 es el precio propuesto para el plan Sucursal. Es un supuesto de negocio, no un precio de venta ni un dato de mercado.',
      error: 'Escribe un monto entre 0.00 y 10,000.00.',
    },
  },
  status: {
    public: 'Dato público',
    derived: 'Dato derivado',
    assumption: 'Supuesto',
    mixed: 'Público y supuesto',
  },
  honesty: {
    title: 'Lo que esta cuenta no dice',
    items: [
      'No estima ventas perdidas por filas. No tenemos una medición pública de abandono en México y no la inventamos.',
      'No estima cuánto efectivo se deja de manejar ni cuánto cuesta manejarlo.',
      'No estima cambios de conversión a CoDi.',
      'No es una medición en tienda ni una promesa de ahorro: los minutos por compra son un supuesto de planeación.',
      'No descuenta días festivos, ausentismo ni picos de demanda: usa 30 días de operación y turnos de 8 horas.',
    ],
  },
  sources: {
    title: 'De dónde salen los números',
    intro:
      'Solo datos públicos. La lista completa, con la frase que respalda cada dato, está en el caso de impacto del repositorio.',
    checked: 'Fuentes consultadas en diciembre de 2026.',
    items: [
      {
        label: 'Tiendas 3B, resultados de 2025 (SEC, 11 de marzo de 2026)',
        href: 'https://www.sec.gov/Archives/edgar/data/1978954/000119312526102363/tbbb_4q25_earnings_relea.htm',
      },
      {
        label: 'Banco de México, Informe Anual 2025: comercios en CoDi',
        href: 'https://www.banxico.org.mx/publicaciones-y-prensa/informe-anual-sobre-las-infraestructuras-de-los-me/%7BDF8FE964-F97C-1B2D-777B-B026EF74C9CF%7D.pdf',
      },
      {
        label: 'INEGI y CNBV, ENIF 2024: efectivo en compras de $500.00 o menos',
        href: 'https://www.cnbv.gob.mx/Inclusi%C3%B3n/Anexos%20Inclusin%20Financiera/Reporte_ENIF2024.pdf',
      },
      {
        label: 'Conasami, salario mínimo vigente en 2026',
        href: 'https://www.gob.mx/conasami/articulos/se-publican-en-el-diario-oficial-de-la-federacion-los-salarios-minimos-vigentes-a-partir-del-1-de-enero-de-2026',
      },
      {
        label: 'Bloomberg Línea, la prueba de 3B de aceptar solo efectivo y CoDi (13 de agosto de 2026)',
        href: 'https://www.bloomberglinea.com/latinoamerica/mexico/tiendas-3b-hasta-donde-ira-la-prueba-de-aceptar-solo-pagos-con-qr-y-efectivo/',
      },
      {
        label: 'ITESM, Centro de Comercio Detallista, cajas de autocobro en México (junio de 2025)',
        href: 'https://centrocomerciodetallista.tec.mx/sites/g/files/vgjovo1571/files/Autopago.pdf',
      },
    ],
  },
  actions: {
    demo: 'Probar la demostración',
    home: 'Ir al inicio',
  },
  announce: (summary: string) => `Resultado actualizado: ${summary}`,
  summary: (hours: string, money: string) => `${hours} horas al día por tienda, ${money} al mes`,
} as const;
