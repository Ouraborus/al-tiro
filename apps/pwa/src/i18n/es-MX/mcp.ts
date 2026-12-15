/**
 * Public MCP server page (`/mcp`, #422). Every claim comes from `docs/integrations/mcp.md` and
 * `apps/mcp/README.md`: phase 1 only, a local stdio server run from the repository, not a hosted
 * endpoint, and no credentials or shopper data.
 */
export const mcp = {
  title: 'Asistente MCP para tu tienda',
  /** Meta description while the page is open. */
  description:
    'Conoce el servidor MCP de Al Tiro: qué hace hoy, qué nunca hace y cómo probarlo en tu equipo.',
  lede: 'Te ayuda a preparar tu tienda, tu catálogo y tus etiquetas. Se ejecuta en tu equipo desde el repositorio, por stdio.',
  tags: {
    phase: 'Fase 1',
    local: 'Local, por stdio',
  },
  what: {
    title: 'Qué es',
    paragraphs: [
      'MCP es un estándar para que un asistente de IA use herramientas de otro programa. El servidor de Al Tiro es local y habla por stdio: lo ejecutas desde tu copia del repositorio y no es un servicio alojado.',
      'El asistente te ayuda a dar de alta tu tienda, entender los requisitos de CoDi, pey y Al Tiro, validar o armar tu catálogo e imprimir etiquetas de código de barras para tu tienda.',
    ],
  },
  today: {
    title: 'Lo que hace hoy',
    badge: 'Fase 1',
    lede: 'Esto es todo lo que incluye la fase 1. No cambia nada en tu tienda.',
    groups: {
      resources: {
        title: 'Recursos de solo lectura',
        items: [
          {
            name: 'al-tiro://docs/merchant-onboarding',
            body: 'Los requisitos para dar de alta tu tienda.',
          },
          {
            name: 'al-tiro://docs/codi-pey-requirements',
            body: 'Los requisitos de CoDi y pey.',
          },
          {
            name: 'al-tiro://docs/al-tiro-model',
            body: 'El modelo de Al Tiro: cuota mensual fija por tienda y sin comisión por ventas.',
          },
        ],
      },
      prompt: {
        title: 'Instrucción',
        item: {
          name: 'onboarding_checklist',
          body: 'Una guía para dar de alta tu tienda, entender CoDi y pey, y armar tu catálogo.',
        },
      },
      tools: {
        title: 'Herramientas',
        items: [
          {
            name: 'validate_catalog',
            body: 'Revisa las filas de tu catálogo y te dice cuáles tienen errores y en qué fila.',
          },
          {
            name: 'generate_barcodes',
            body: 'Asigna códigos EAN-13 de uso interno y devuelve una hoja de etiquetas en SVG.',
          },
        ],
      },
    },
  },
  limits: {
    title: 'Lo que nunca hace',
    lede: 'La fase 1 es de solo lectura y no toca tus llaves ni los datos de tus compradores.',
    items: [
      'Nunca te pide, acepta, guarda ni registra llaves de pey, contraseñas, CLABE ni otras credenciales. Las llaves se capturan solo en /alta.',
      'No hace llamadas de red: se comunica por stdio, sin transporte HTTP.',
      'No crea, solicita, consulta, cancela ni concilia cobros de CoDi.',
      'No expone datos personales de compradores, comprobantes ni compras.',
      'Los precios son centavos enteros y positivos: no acepta decimales.',
    ],
  },
  tryIt: {
    title: 'Cómo probarlo',
    local:
      'Es un servidor local por stdio: se ejecuta desde el repositorio y no es un servicio alojado ni tiene una dirección HTTP.',
    snippets: {
      commands: {
        label: 'Comandos',
        copy: 'Copiar comandos',
        text: 'npm run build\nnode apps/mcp/dist/main.js',
      },
      client: {
        label: 'Configuración para tu cliente MCP',
        copy: 'Copiar configuración',
        text: '{\n  "mcpServers": {\n    "al-tiro": {\n      "command": "node",\n      "args": ["/absolute/path/to/al-tiro/apps/mcp/dist/main.js"]\n    }\n  }\n}',
      },
    },
    pathHint: 'Usa la ruta absoluta de tu copia del repositorio en lugar de la ruta de ejemplo.',
    copied: 'Copiado',
    copyFailed: 'No pudimos copiar. Selecciona el texto y cópialo a mano.',
  },
  next: {
    title: 'Lo que viene',
    planned: 'Planeado, no implementado',
    lede: 'Estas fases están planeadas, no implementadas. Las llaves de API por tienda todavía no existen.',
    phases: [
      {
        step: 'Fase 2',
        title: 'Llaves y catálogo',
        body: 'Llaves de API por tienda y sincronización de catálogo: listar, consultar y dar de alta productos.',
      },
      {
        step: 'Fase 3',
        title: 'Métricas',
        body: 'Resumen de ventas, productos más vendidos y estadísticas de revisiones.',
      },
    ],
    note: 'Hoy el servidor expone exactamente dos herramientas: validate_catalog y generate_barcodes.',
  },
  links: {
    title: 'Código y documentación',
    lede: 'El servidor y su referencia están en el repositorio público de Al Tiro en GitHub.',
    code: 'Ver el código en GitHub',
    docs: 'Leer la documentación del MCP',
    repo: 'Ver el repositorio completo',
  },
  home: 'Ir al inicio',
} as const;
