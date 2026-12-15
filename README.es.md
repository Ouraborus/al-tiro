<!-- language:start -->
[English](README.md) · **Español**
<!-- language:end -->

# Al Tiro

[![CI](https://github.com/Ouraborus/al-tiro/actions/workflows/ci.yml/badge.svg)](https://github.com/Ouraborus/al-tiro/actions/workflows/ci.yml)

> Escanea, paga y sal. Al tiro.

**Al Tiro es la caja de autoservicio en el teléfono del comprador.** Cualquier comercio que acepte
CoDi conecta su propia cuenta de pey e imprime un QR de entrada; los compradores escanean sus
propios productos, pagan con **CoDi a través de la API de pey** directo a la cuenta de ese comercio
y salen con un comprobante digital firmado que el personal verifica en un solo escaneo, en lugar de
hacer fila en la caja. El dinero llega directo a cada comercio; Al Tiro vende una suscripción de
software fija, nunca una comisión ([modelo de negocio](docs/BUSINESS_MODEL.md)).

Hecho para la **Hackatón México 2026** (hackatonmexico.com).

**Para jueces:** [demo en vivo](#pruébalo-en-dos-minutos) ·
[Guía de pruebas](https://al-tiro.onrender.com/#pruebas) ·
[instrucciones de prueba](docs/submission/instrucciones-de-prueba.md) ·
[mapa de evaluación](docs/EVALUATION_MAP.md) ·
[diagramas de arquitectura](#diagramas-de-arquitectura) ·
[cobro real con CoDi en producción](docs/evidence/production-test.md) ·
[componentes de terceros](DECLARACION.md)

![Animación a pantalla dividida del mismo supermercado: a la izquierda, la gente hace fila en la caja; a la derecha, una compradora escanea productos y paga con CoDi desde su teléfono, muestra el comprobante y sale](docs/screenshots/video/comparison.gif)

## Pruébalo en dos minutos

<!-- HACKATHON(#31): remove after Hackatón México 2026 -->
**Nota de la hackatón:** la tienda **Demo** simula el pago; solo **Kati** (`kati`, registrada en
`/alta` como la de cualquier comercio) cobra real con la cuenta CoDi ofrecida por Hackatón.
Cualquier otra tienda corre en **modo demostración**: pagos simulados y ninguna llave se envía a pey
ni se guarda (`LIVE_PAYMENT_STORES`, [decisión de reglas](docs/BUSINESS_MODEL.md#rules-decision-31)).
<!-- HACKATHON(#31): remove after Hackatón México 2026 -->

En tu teléfono: [al-tiro.onrender.com](https://al-tiro.onrender.com). La raíz es la página de
presentación pública: explica el producto y el botón **Probar la demo** de su portada abre el
acceso con las cuatro cuentas demo a la vista, cada una llena el formulario con un toque. **Inicio**
entra a la app. La pantalla del comprador es `/tiendas`. Su
[Guía de pruebas](https://al-tiro.onrender.com/#pruebas) recorre los caminos de prueba y el
catálogo demo sin leer el repositorio.

| Tienda | Enlace | Cómo cobra |
|---|---|---|
| **Kati** | [/s/kati](https://al-tiro.onrender.com/s/kati) | CoDi real con la cuenta CoDi ofrecida por Hackatón; la tienda del equipo, registrada en `/alta` |
| **Súper Al Tiro Demo** | [/s/demo](https://al-tiro.onrender.com/s/demo) | Banco simulado: no se mueve dinero |

- **Un solo login para todos los roles:** `/entrar` con el mismo correo y contraseña
  (`al-tiro-demo` para las cuatro cuentas de demostración):
  - **Comprador** `comprador@al-tiro.mx` → `/tiendas`, la lista de tiendas, y `/compras`; al
    abrir el QR de una tienda entra directo al escáner.
  - **Vendedor** `demo@al-tiro.mx` → `/alta` y `/panel`; su semana de ventas es ficticia y está
    etiquetada "Datos de demostración" (`SEED_DEMO_SALES`, #108).
  - **Revisor** `revisor@al-tiro.mx` → `/staff`, asignado por el vendedor de demostración a la tienda de demostración.
  - **Admin** `admin@al-tiro.mx` → `/admin`, la vista de plataforma y el directorio de cuentas, de
    solo lectura. Es el único admin y se crea con un comando del operador (no se siembra,
    ADR-0026); como su contraseña es pública, los vendedores y revisores reales se ven ocultos
    (`v•••@example.com`).
- **Los datos de demostración son opt-in:** el demo público corre como entorno de depuración
  (`APP_ENV=debug`, ADR-0021). Un despliegue de producción (`APP_ENV=production`) arranca vacío y
  nunca siembra la tienda de demostración ni esas cuentas.
- **Una sola credencial en el mostrador:** el personal verifica con la cuenta de revisor en
  `/staff`; no hay código de tienda ni PIN (ADR-0022). Cada vendedor crea a sus revisores en
  `/alta` y les asigna sus propias tiendas; un revisor verifica las tiendas que tiene asignadas y
  ninguna otra (ADR-0025).
- **Catálogo de prueba:** [`docs/demo/barcodes.html`](docs/demo/barcodes.html) es imprimible.
- **En local:** `cp .env.example .env && npm install && npm run dev` (API en `:3000`, PWA en
  `:5173`). Instalación, comandos y pruebas: [guía de desarrollo](docs/DEVELOPMENT.md).

## Cómo funciona

1. El comprador entra una vez en `/entrar` y escanea el QR de entrada de la tienda → la app lo
   lleva directo al escáner, con una sesión de compra ligada a su cuenta.
2. Escanea productos con la cámara del teléfono (PWA, no hay nada que instalar). Frutas y verduras
   se pesan y el personal pega una etiqueta de precio que el comprador escanea.
3. Paga con una **solicitud de cobro CoDi** generada a través de la API de pey.
4. El webhook de pey confirma el pago → Al Tiro emite un **comprobante digital firmado**.
5. El personal escanea el QR del comprobante: Al Tiro prueba que es auténtico y está pagado,
   muestra qué se compró y una política de riesgo decide revisiones rápidas al azar.
6. Un comerciante se registra en `/alta`, imprime su QR de entrada y sigue sus ventas, horas pico y
   revisiones de salida en `/panel` ([alta de comercios](docs/MERCHANT_ONBOARDING.md)); la pantalla
   también ofrece la [página del MCP](https://al-tiro.onrender.com/mcp) opcional para comerciantes
   que usan un asistente de IA. Después de la hackatón sus pagos pasan a reales cuando su propia
   cuenta de pey está `ACTIVE`.

## Diagramas de arquitectura

Diagramas respaldados por el código, publicados en GitHub Pages: cada nodo cita el archivo y el
rango de líneas del repositorio contra los que se verificó. Abre un diagrama para usar el visor
interactivo (temas claro y oscuro, evidencia por nodo, exportación SVG); las exportaciones
estáticas de cada tabla se generan desde la misma fuente.

<!-- diagrams:start -->
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/export/system-architecture-dark.svg">
  <img src="docs/diagrams/export/system-architecture-light.svg" alt="Diagrama: el teléfono del comprador ejecuta la PWA de Al Tiro, que llama a los adaptadores HTTP; el núcleo de aplicación lee y escribe SQLite mediante repositorios y cobra con las pasarelas de pago de cada tienda, y esas pasarelas llaman a la API de pey. Un webhook firmado regresa de pey a los adaptadores HTTP; los jobs programados sostienen un arriendo persistido en SQLite y reportan a /health.">
</picture>

*Generados el 2026-12-08 desde el commit `8db1087`; cada nodo cita el archivo y las líneas del repositorio contra los que se verificó.*

| Diagrama | Tipo | Qué responde | SVG estático |
|---|---|---|---|
| [Arquitectura del sistema](https://ouraborus.github.io/al-tiro/diagrams/system-architecture.html) | arquitectura | Componentes, límites de ejecución, el recorrido del comprador, el retorno del webhook y SSE, con jobs arrendados y reclamos de entrega. | [light](docs/diagrams/export/system-architecture-light.svg) · [dark](docs/diagrams/export/system-architecture-dark.svg) |
| [Pagar y salir](https://ouraborus.github.io/al-tiro/diagrams/pay-and-leave.html) | secuencia | Desde la solicitud de cobro hasta el comprobante confirmado por el proveedor y la revisión de salida. | [light](docs/diagrams/export/pay-and-leave-light.svg) · [dark](docs/diagrams/export/pay-and-leave-dark.svg) |
| [Ciclo de vida del checkout y del pago](https://ouraborus.github.io/al-tiro/diagrams/checkout-lifecycle.html) | ciclo de vida | Máquina de estados del pago y qué código puede moverla. | [light](docs/diagrams/export/checkout-lifecycle-light.svg) · [dark](docs/diagrams/export/checkout-lifecycle-dark.svg) |
| [Esquema de persistencia en SQLite](https://ouraborus.github.io/al-tiro/diagrams/persistence-erd.html) | ERD | Cada tabla de SQLite, columna física, llave y relación semántica. | [light](docs/diagrams/export/persistence-erd-light.svg) · [dark](docs/diagrams/export/persistence-erd-dark.svg) |
| [Enrutamiento de webhooks del proveedor](https://ouraborus.github.io/al-tiro/diagrams/webhook-routing.html) | flujo | Cómo una URL firmada enruta los eventos de pago y `bank.account.updated`, y deduplica las entregas. | [light](docs/diagrams/export/webhook-routing-light.svg) · [dark](docs/diagrams/export/webhook-routing-dark.svg) |
<!-- diagrams:end -->

## Limitaciones

- **Seis cobros reales con CoDi hasta ahora**: el de MXN 1.00 del 1 de diciembre en la tienda Demo
  (entonces la tienda real) y cinco de MXN 0.01 en Kati (11 y 14 de diciembre, incluido el del
  video); todos por push, ninguno por QR. Los ids de transacción de pey de los cobros de Kati siguen
  `[pendiente]` ([evidencia](docs/evidence/production-test.md)).
- Durante la hackatón, las demás tiendas corren en modo demostración (ver la nota de arriba).
- **No se emite ningún CFDI.** El backend de facturación está probado solo contra un PAC falso
  (#132).
- **El servidor MCP es solo fase 1** (#34): un servidor stdio (`apps/mcp`) con recursos de alta, el prompt `onboarding_checklist`, `validate_catalog` y `generate_barcodes` (etiquetas EAN-13 de uso interno). No necesita credenciales, no modifica ninguna tienda y no tiene herramientas de cobro CoDi. Las llaves de API por tienda y las herramientas de catálogo y métricas de las fases 2 y 3 están planeadas, no implementadas ([integración MCP](docs/integrations/mcp.md)).
- La API corre como una sola instancia sobre SQLite; el escalado horizontal está planeado, no
  desplegado.
- El LCP de Lighthouse está un poco por encima del presupuesto de 2 s en algunas pantallas
  ([rendimiento](docs/PERFORMANCE.md)).

## El mercado

Las cifras que cita Al Tiro son públicas, tienen fecha y están registradas con su fuente primaria:

- **22.1 millones de cuentas CoDi validadas** al 17 de noviembre de 2025 (Banco de México, codi.org.mx).
- **1,081 comercios inscritos en CoDi** al cierre de 2025 (Banco de México, Informe Anual 2025, p. 20).
- **85% de las personas encuestadas** usa efectivo con más frecuencia para compras de hasta MXN 500 en 2024 (INEGI y CNBV, ENIF 2024, p. 59).
- **Ticket promedio de MXN 94.90** en Tiendas 3B en 2025 (su reporte 4T25 ante la SEC, 11 de marzo de 2026).

El [estudio de mercado](docs/MARKET_STUDY.md) explica la brecha y lo que no se mide; el
[registro de cifras](docs/evidence/figure-register.md) lleva cada número a su fuente y fecha de
corte, y [market-research-gaps.md](docs/evidence/market-research-gaps.md) enumera lo que no se pudo
verificar. Las mismas tarjetas están en el landing en [`/#mercado`](https://al-tiro.onrender.com/#mercado).

## Documentación

| Documento | Qué responde |
|---|---|
| [`docs/EVALUATION_MAP.md`](docs/EVALUATION_MAP.md) | Cada criterio de evaluación con evidencia verificable |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Arquitectura hexagonal, puertos y adaptadores, flujos |
| [`docs/integrations/mcp.md`](docs/integrations/mcp.md) | Servidor MCP fase 1: herramientas, recursos, prompt y límites |
| [`docs/IMPACT.md`](docs/IMPACT.md) | El problema con fuentes y el caso público de Tiendas 3B |
| [`docs/MARKET_STUDY.md`](docs/MARKET_STUDY.md) | La oportunidad con cifras con fuente y fecha, sin estimación de tamaño de mercado |
| [`docs/evidence/figure-register.md`](docs/evidence/figure-register.md) | Cada cifra publicada, su fuente primaria y su fecha de corte |
| [`docs/evidence/market-research-gaps.md`](docs/evidence/market-research-gaps.md) | Lo que no se pudo verificar y la URL exacta para el dueño |
| [`docs/BUSINESS_MODEL.md`](docs/BUSINESS_MODEL.md) | Cómo se sostiene Al Tiro sin tocar el dinero de los comercios |
| [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md) | Rendimiento y accesibilidad medidos |
| [`docs/OPERATIONS.md`](docs/OPERATIONS.md) | Despliegue, secretos, rollback y monitoreo |
| [`docs/HACKATHON_CONSTRAINTS.md`](docs/HACKATHON_CONSTRAINTS.md) | Reglas oficiales y lista de cumplimiento |
| [`/privacidad`](https://al-tiro.onrender.com/privacidad) | Aviso de privacidad publicado |
| [`/mcp`](https://al-tiro.onrender.com/mcp) | Página pública del servidor MCP: fase 1, cómo probarlo y sus límites; enlazada desde la landing y el alta |
| [`docs/adr/`](docs/adr/) | Registros de decisiones de arquitectura |
| [`DECLARACION.md`](DECLARACION.md) | Componentes previos y de terceros |
| [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) | Instalación, comandos, pruebas y flujo de documentación |

## Aviso

Al Tiro es una propuesta independiente. Tiendas 3B se cita solo como caso de estudio público de un
comercio minorista que ha probado públicamente dejar de aceptar tarjetas. **No tiene relación ni
sociedad con Tiendas 3B, pey ni Banco de México.** La tienda de demostración es ficticia.
