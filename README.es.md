<!-- language:start -->
[English](README.md) · **Español**
<!-- language:end -->

# Al Tiro

[![CI](https://github.com/Ouraborus/al-tiro/actions/workflows/ci.yml/badge.svg)](https://github.com/Ouraborus/al-tiro/actions/workflows/ci.yml)

> Escanea, paga y sal. Al tiro.

**Al Tiro es la caja de autoservicio en el teléfono del comprador.** Cualquier comercio que acepte
CoDi se registra, conecta su propia cuenta de pey e imprime un QR de entrada; los compradores
escanean sus propios productos, pagan con **CoDi a través de la API de pey** directo a la cuenta
de ese comercio y salen con un comprobante digital firmado que el personal verifica en un solo
escaneo, en lugar de hacer fila en la caja.

**Enlaces rápidos para jueces:** [demo en vivo](#pruébalo-en-dos-minutos) ·
[instrucciones de prueba](docs/submission/instrucciones-de-prueba.md) ·
[mapa de evaluación](docs/EVALUATION_MAP.md) ·
[diagramas de arquitectura](#diagramas-de-arquitectura) ·
[cobro real con CoDi en producción](docs/evidence/production-test.md) ·
[componentes de terceros](DECLARACION.md)

![Animación a pantalla dividida del mismo supermercado: a la izquierda, la gente hace fila en la caja; a la derecha, una compradora escanea productos y paga con CoDi desde su teléfono, muestra el comprobante y sale](docs/screenshots/video/comparison.gif)

El dinero llega directo a la cuenta de cada comercio; Al Tiro cobra a los
comercios una suscripción de software fija, nunca una comisión
([modelo de negocio](docs/BUSINESS_MODEL.md)). Los supermercados de descuento como Tiendas 3B,
que han probado públicamente el cobro solo con efectivo y CoDi en algunas tiendas, son el caso
de estudio que motiva el producto. Hecho para la **Hackatón México 2026** (hackatonmexico.com).

**Enlaces rápidos para jueces:** [demo en vivo](#pruébalo-en-dos-minutos) ·
[instrucciones de prueba](docs/submission/instrucciones-de-prueba.md) ·
[mapa de evaluación](docs/EVALUATION_MAP.md) ·
[diagramas de arquitectura](#diagramas-de-arquitectura) ·
[cobro real con CoDi en producción](docs/evidence/production-test.md) ·
[componentes de terceros](DECLARACION.md)

## Pruébalo en dos minutos

<!-- HACKATHON(#31): remove after Hackatón México 2026 -->
**Durante la Hackatón México 2026** solo la tienda del equipo (`katia`) cobra dinero real, con la
llave de pey del titular de las credenciales hacia su propia cuenta. Cualquier otra tienda,
incluida la que se registra en `/alta`, corre en **modo demostración**: el comerciante puede probar
toda la conexión con pey, pero las llaves no se envían a pey ni se guardan, y los compradores pagan
con el banco simulado (`LIVE_PAYMENT_STORES`, [decisión de reglas](docs/BUSINESS_MODEL.md#rules-decision-31)).
<!-- HACKATHON(#31): remove after Hackatón México 2026 -->

**En tu teléfono:** [al-tiro.onrender.com](https://al-tiro.onrender.com) ofrece dos tiendas:

| Tienda | Enlace | Cómo cobra |
|---|---|---|
| **Tienda de Katia** | [/s/katia](https://al-tiro.onrender.com/s/katia) | CoDi real a la cuenta de la tienda |
| **Súper Al Tiro Demo** | [/s/demo](https://al-tiro.onrender.com/s/demo) | Banco simulado: no se mueve dinero |

Ambas tienen el catálogo de prueba imprimible en [`docs/demo/barcodes.html`](docs/demo/barcodes.html).
El servicio se mantiene despierto (Render Starter) y guarda sus datos en un disco persistente, así
que las tiendas y las compras sobreviven a los despliegues. No hay arranque en frío.

**Panel de ventas:** entra con el comerciante de demostración publicado,
**`demo@al-tiro.mx` / `al-tiro-demo`**, y abre `/panel` para ver una semana de ventas, comprobantes
y revisiones de salida etiquetada como **"Datos de demostración"**. Esa semana es dato ficticio
cargado para la demo (`SEED_DEMO_SALES`, #108): nunca es actividad real, nunca cuenta como
evidencia y la tienda `demo` no puede cobrar dinero real.

**En local:**

```bash
cp .env.example .env   # ADAPTERS=fake por defecto
npm install
npm run dev            # API en :3000, PWA en :5173
```

Abre `http://localhost:5173`: la página de entrada lista las dos tiendas. Sin credenciales de pey
la tienda real también usa el banco simulado, y `ADAPTERS=fake` carga el inventario de **prueba**
en ambas (una tienda registrada en `/alta` empieza vacía a menos que copie el catálogo). Ver
[`docs/demo/`](docs/demo/README.md).

**Personal:** `/staff` con código de tienda y PIN: `demo` / `4821`, o `katia` / `4822` —
credenciales de demostración publicadas; un despliegue real configura `STAFF_PINS` y `STAFF_TOKENS`.

**Comercios:** `/alta` (o el enlace de la página de entrada) crea una cuenta de comerciante, con
correo y contraseña o con **Continuar con Google**, que entrega un correo verificado por Google.
La sesión del navegador vive en una cookie HttpOnly
([ADR-0011](docs/adr/0011-merchant-session-cookie.md)) y el inicio de sesión tiene límite de
intentos. El comerciante registra una tienda, puede copiar el catálogo de demostración e imprime
su QR de entrada. El paso 2 muestra la URL exacta del webhook para pegar en pey y el formulario de
llave de API y secreto del webhook ([alta de comercios](docs/MERCHANT_ONBOARDING.md)). Durante la
hackatón estas tiendas corren en modo demostración (`LIVE_PAYMENT_STORES`): la pantalla lo dice
antes de pegar nada, las llaves no se envían a pey ni se guardan, y la cuenta llega a un estado
activo simulado. Un aviso flotante dice "demo" en cada pantalla del comprador de una tienda
simulada y en las pantallas del comerciante de una tienda en modo demostración.
<!-- HACKATHON(#31): remove after Hackatón México 2026 -->

## Cómo funciona

1. El comprador escanea el QR de entrada de la tienda → empieza una sesión de compra.
2. Escanea productos con la cámara del teléfono (PWA, no hay nada que instalar).
3. Frutas y verduras se pesan con el personal en el área de empaque, que pega una etiqueta de
   precio que el comprador escanea como cualquier producto.
4. Paga con una **solicitud de cobro CoDi** generada a través de la API de pey.
5. El webhook de pey confirma el pago → Al Tiro emite un **comprobante digital firmado**.
6. El personal escanea el QR del comprobante: Al Tiro prueba que es auténtico y está pagado,
   muestra qué se compró y una política de riesgo decide revisiones rápidas al azar.
7. Un dueño de tienda se registra en `/alta` y obtiene un QR de entrada; si copia el catálogo de
   demostración, se puede comprar de inmediato. Durante la hackatón sus pagos son siempre
   simulados (modo demostración, `LIVE_PAYMENT_STORES`); después pasan a reales cuando su propia
   cuenta de pey está `ACTIVE`. <!-- HACKATHON(#31): remove after Hackatón México 2026 -->
8. El panel del comerciante (`/panel`) muestra ventas reales, horas pico y tasas de revisión de
   salida, y el inicio de sesión funciona con Google
   ([ADR-0012](docs/adr/0012-google-sign-in.md)). Siguiente para comercios: el **servidor MCP**
   para conectar inventario y asistentes de IA (#34, todavía no construido), y la facturación CFDI:
   su backend está probado solo contra un PAC falso, no hay PAC conectado (#132) y no se emite
   ningún CFDI.

## Diagramas de arquitectura

Cinco diagramas respaldados por el código, generados con la skill `archify`: cada nodo cita el
archivo y el rango de líneas del repositorio contra los que se verificó. Abre el archivo `.html`
de un diagrama en el navegador para usar el visor interactivo (temas claro y oscuro, un pasaporte
semántico por nodo y exportación SVG); las imágenes de abajo son las exportaciones estáticas, que
regenera `npm run docs:diagrams`.

<!-- diagrams:start -->
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/export/system-architecture-dark.svg">
  <img src="docs/diagrams/export/system-architecture-light.svg" alt="Diagrama: el teléfono del comprador ejecuta la PWA de Al Tiro, que llama a los adaptadores HTTP; el núcleo de aplicación lee y escribe SQLite mediante repositorios y cobra con las pasarelas de pago de cada tienda, y esas pasarelas llaman a la API de pey. Un webhook firmado regresa de pey a los adaptadores HTTP.">
</picture>

*Generados el 2026-12-07 desde el commit `629a7c8`; cada nodo cita el archivo y las líneas del repositorio contra los que se verificó. Abre un archivo `.html` de [`docs/diagrams/`](docs/diagrams/README.md) para ver el visor interactivo.*

| Diagrama | Tipo | Qué responde | SVG estático |
|---|---|---|---|
| [Arquitectura del sistema](docs/diagrams/system-architecture.html) | arquitectura | Componentes, límites de ejecución, el recorrido del comprador, el retorno del webhook y SSE. | [light](docs/diagrams/export/system-architecture-light.svg) · [dark](docs/diagrams/export/system-architecture-dark.svg) |
| [Pagar y salir](docs/diagrams/pay-and-leave.html) | secuencia | Desde la solicitud de cobro hasta el comprobante confirmado por el proveedor y la revisión de salida. | [light](docs/diagrams/export/pay-and-leave-light.svg) · [dark](docs/diagrams/export/pay-and-leave-dark.svg) |
| [Ciclo de vida del checkout y del pago](docs/diagrams/checkout-lifecycle.html) | ciclo de vida | Máquina de estados del pago y qué código puede moverla. | [light](docs/diagrams/export/checkout-lifecycle-light.svg) · [dark](docs/diagrams/export/checkout-lifecycle-dark.svg) |
| [Esquema de persistencia en SQLite](docs/diagrams/persistence-erd.html) | ERD | Cada tabla de SQLite, columna física, llave y relación semántica. | [light](docs/diagrams/export/persistence-erd-light.svg) · [dark](docs/diagrams/export/persistence-erd-dark.svg) |
| [Enrutamiento de webhooks del proveedor](docs/diagrams/webhook-routing.html) | flujo | Cómo una URL firmada enruta los eventos de pago y `bank.account.updated`. | [light](docs/diagrams/export/webhook-routing-light.svg) · [dark](docs/diagrams/export/webhook-routing-dark.svg) |
<!-- diagrams:end -->

## Documentación

| Documento | Para qué sirve |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Reglas de trabajo: arquitectura, diseño, pruebas, redacción |
| [`DESIGN.md`](DESIGN.md) | Sistema de diseño: color, tipografía, layout, movimiento, componentes |
| [`docs/HACKATHON_CONSTRAINTS.md`](docs/HACKATHON_CONSTRAINTS.md) | Reglas oficiales, entregables y lista de cumplimiento |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Arquitectura hexagonal, puertos y adaptadores, flujos |
| [`docs/EXECUTION_PLAN.md`](docs/EXECUTION_PLAN.md) | Hitos, orden de issues, flujo por pantalla |
| [`docs/diagrams/`](docs/diagrams/) | Diagramas de arquitectura respaldados por el código (HTML autónomo + exportaciones SVG) |
| [`docs/UX_WRITING.md`](docs/UX_WRITING.md) | Voz, reglas y glosario del texto de la PWA (es-MX) |
| [`docs/EVALUATION_MAP.md`](docs/EVALUATION_MAP.md) | Evidencia para cada criterio de evaluación |
| [`docs/IMPACT.md`](docs/IMPACT.md) | El problema con fuentes, el valor modelado para el comercio y lo que no medimos |
| [`docs/BUSINESS_MODEL.md`](docs/BUSINESS_MODEL.md) | Cómo Al Tiro se sostiene sin tocar el dinero de los comercios |
| [`docs/OPERATIONS.md`](docs/OPERATIONS.md) | Despliegue, secretos, rollback y monitoreo de la demo pública |
| [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md) | Resultados de Lighthouse contra el presupuesto de rendimiento y accesibilidad |
| [`docs/integrations/pey.md`](docs/integrations/pey.md) | Cómo usa Al Tiro la API de pey: solicitudes CoDi, webhooks, cuentas por comercio |
| [`docs/evidence/production-test.md`](docs/evidence/production-test.md) | Pruebas de CoDi con dinero real en producción: un cobro liquidado, con la transacción de pey como evidencia, y un intento rechazado |
| [`docs/submission/`](docs/submission/) | Lo que pide el portal de la Hackatón México 2026: descripción, instrucciones de prueba, equipo |
| [`/privacidad`](https://al-tiro.onrender.com/privacidad) | Aviso de privacidad publicado: qué guarda hoy Al Tiro de compradores y comercios (fuente: `privacy` en `apps/pwa/src/i18n/es-MX.ts`) |
| [`docs/legal/aviso-de-privacidad.md`](docs/legal/aviso-de-privacidad.md) | Borrador del aviso para los registros de comprador propuestos en el ADR-0005 (no vigente) |
| [`docs/adr/`](docs/adr/) | Registros de decisiones de arquitectura |
| [`DECLARACION.md`](DECLARACION.md) | Componentes previos y de terceros |

## Instalación

Requiere Node.js 22.12+.

```bash
# .env.example se genera desde el esquema de configuración; regenera con `npm run env:docs`.
cp .env.example .env   # ADAPTERS=fake funciona sin credenciales de pey
npm install
npm run dev            # API en :3000, PWA en :5173
```

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run dev` | API + PWA en modo watch |
| `npm run build` | Compila paquetes, API y PWA |
| `npm run typecheck` | Revisa tipos de fuentes y pruebas |
| `npm test` | Todos los proyectos de Vitest: unit, pwa, integration, architecture |
| `npm run test:coverage` | La misma suite con los pisos de cobertura por capa (#186) |
| `npm run test:unit` | Solo pruebas de dominio, unitarias/contrato de la API y de la PWA |
| `npm run test:integration` | Flujos de la API por el composition root con adaptadores falsos |
| `npm run test:e2e` | Playwright sobre la app compilada en 360×780 (corre `npm run build` antes; `npx playwright install chromium` una vez) |
| `npm run test:architecture` | Demuestra que las fronteras de importación se respetan |
| `npm run lint` / `npm run format:check` | ESLint (con reglas de arquitectura) / Prettier |
| `npm run env:docs` / `env:docs:check` | Regenera / verifica `.env.example` y la tabla de variables de OPERATIONS desde el esquema (#193) |
| `npm run docs:diagrams` | Reexporta a SVG claro/oscuro los diagramas que cambiaron y reescribe el cambio de idioma y la navegación de diagramas del README (necesita la skill `archify` y Chrome) |
| `npm run docs:check` | Compuerta de documentación: docs generados, numeración de ADR, enlaces, inventario y exportaciones de diagramas, bloques del README, conteos documentados y la marca de revisión del EVALUATION_MAP |
| `npm run docs:sync` | Regenera OpenAPI, docs de variables y exportaciones de diagramas, refresca los bloques del README y después corre `docs:check` |
| `npm run docs:counts` / `docs:review` | Vuelve a correr las suites y reescribe los conteos documentados / marca `docs/EVALUATION_MAP.md` como revisado (los usa la skill docs-sync) |

## Verificación local

Corre las mismas compuertas que CI, de la más rápida a la más lenta. El ciclo rápido tarda desde
segundos hasta alrededor de un minuto:

```bash
npx vitest run --changed        # solo las pruebas afectadas por los cambios sin commitear
npm run typecheck
npm run lint && npm run format:check
npm test                        # todos los proyectos de Vitest, como chequeo final antes del push
```

`npm run test:coverage` corre la misma suite con los pisos por capa: 90 % para
`packages/domain`, y 85 % de sentencias / 80 % de ramas para `apps/api/src/application`,
`apps/api/src/adapters` y `packages/contracts`. Los pisos son un trinquete: sube un valor cuando
suba la cobertura, nunca lo bajes para que pase un cambio. Algunas suites de dominio (precisión de
dinero, zonas horarias de México) son pesadas y pueden exceder el tiempo cuando varios agentes
comparten una máquina; vuelve a correr una aislada (`npx vitest run packages/domain/src/money`) y
confía en CI para la matriz completa.

### Documentación

La documentación es parte de la Definition of Done (AGENTS.md §7). Después de cada PR corre la
**skill `docs-sync`** (`.claude/skills/docs-sync/SKILL.md`): mapea el diff a los documentos que
deben cambiar, regenera `docs/api/openapi.json`, `.env.example`, la tabla de variables de
OPERATIONS y los bloques de diagramas/README, vuelve a medir los conteos de pruebas y mantiene
actuales los cinco diagramas respaldados por el código. `npm run docs:check` es la compuerta de
CI; `npm run docs:sync` es la regeneración rápida; `npm run docs:counts` y `npm run docs:review`
son los dos comandos que vuelven a fechar la evidencia de `docs/EVALUATION_MAP.md`.

La concurrencia está cubierta por `apps/api/test/contracts/concurrency.test.ts` y
`apps/api/test/integration/concurrency.test.ts`; las pruebas nuevas de dos escritores deben usar
los helpers `together`/`gate`/`rendezvous` de `apps/api/test/support/concurrency.ts` en lugar de
confiar en la suerte del planificador. Playwright es la compuerta de fusión de UI y corre en CI;
en local necesita compilar primero (`npm run build && npx playwright install chromium && npm run test:e2e`).

## Estructura del repositorio

```
apps/api            API HTTP — hexagonal (application · adapters · main)
apps/pwa            PWA mobile-first — una carpeta por pantalla
packages/domain     Núcleo de negocio puro (solo decimal.js, dentro de Money)
packages/contracts  Esquemas compartidos de la API
packages/testing    Dobles deterministas y constructores de dominio
tests/architecture  Reglas de arquitectura ejecutables
docs/               Arquitectura, ADRs, plan, restricciones, diagramas, capturas
```

## Aviso

Al Tiro es una propuesta independiente. Tiendas 3B se cita solo como caso de estudio público de
un comercio minorista que ha probado públicamente dejar de aceptar tarjetas. **No tiene relación
ni sociedad con Tiendas 3B, pey ni Banco de México.** La tienda de demostración es ficticia.
