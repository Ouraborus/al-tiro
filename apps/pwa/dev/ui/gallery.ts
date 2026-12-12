/**
 * Development-only component gallery (`/dev/ui/`). Composes the primitives into the shapes of the
 * real shopper screens (store band, cart with dock, checkout ticket) so the design system can be
 * reviewed on a real phone, in light and dark. Not shipped in the app build.
 */
import { defineElements, logoMarkHtml } from '../../src/ui';
import './gallery.css';

defineElements();

const icon = (name: string) =>
  `<span class="at-icon" style="--icon: var(--icon-${name})" aria-hidden="true"></span>`;

const root = document.getElementById('gallery');
if (!root) throw new Error('Missing #gallery');

root.innerHTML = `
<header class="at-band">
  <div class="at-band__top">
    <span class="at-wordmark">${logoMarkHtml}Al Tiro</span>
    <button class="at-icon-button" type="button" aria-label="Ayuda" data-sheet>${icon('info')}</button>
  </div>
  <div class="at-band__body">
    <span class="at-chip">${icon('store')}Súper Al Tiro Demo</span>
    <h1 class="at-display">Escanea, paga y sal.</h1>
    <p class="at-band__lede">Escanea cada producto con tu cámara y paga con CoDi desde la app de tu banco.</p>
  </div>
  <at-demo-notice
    heading="Estás en una tienda de demostración"
    body="Aquí los pagos son simulados: no se te cobra nada."
    strip-label="Modo demostración · pagos simulados"
    collapse-label="Ocultar el aviso"
    expand-label="Ver el aviso de demostración"
  ></at-demo-notice>
</header>

<div class="g-content">
  <section class="g-section" aria-labelledby="g-cart">
    <div class="g-heading">
      <h2 id="g-cart">Tu carrito</h2>
      <span class="at-badge">4 productos</span>
    </div>
    <ul class="at-list at-surface">
      <li class="at-row at-row--new" data-new-row>
        <span class="at-row__lead">${icon('basket')}</span>
        <span class="at-row__body">
          <span class="at-row__title">Leche deslactosada Alpura 1 L</span>
          <span class="at-row__meta">$28.50 c/u</span>
        </span>
        <span class="at-row__trail">
          <at-quantity-stepper value="2" min="0" max="10" label="Cantidad de leche deslactosada"
            decrement-label="Quitar una" increment-label="Agregar una"></at-quantity-stepper>
        </span>
      </li>
      <li class="at-row">
        <span class="at-row__lead at-row__lead--weighed">${icon('scales')}</span>
        <span class="at-row__body">
          <span class="at-row__title">Jitomate saladet</span>
          <span class="at-row__meta">745 g · $32.90/kg</span>
        </span>
        <span class="at-row__trail"><at-price centavos="2451"></at-price></span>
      </li>
      <li class="at-row">
        <span class="at-row__lead">${icon('basket')}</span>
        <span class="at-row__body">
          <span class="at-row__title">Tortillinas Tía Rosa 310 g</span>
          <span class="at-row__meta">$21.00 c/u</span>
        </span>
        <span class="at-row__trail"><at-price centavos="2100"></at-price></span>
      </li>
      <li class="at-row">
        <span class="at-row__lead">${icon('basket')}</span>
        <span class="at-row__body">
          <span class="at-row__title">Frijoles bayos La Costeña 560 g</span>
          <span class="at-row__meta">$30.95 c/u</span>
        </span>
        <span class="at-row__trail"><at-price centavos="3095"></at-price></span>
      </li>
    </ul>
    <button class="at-button at-button--ghost g-inline-action" type="button" data-sheet>
      ${icon('scales')}¿Llevas fruta o verdura?
    </button>
  </section>

  <section class="g-section" aria-labelledby="g-checkout">
    <h2 id="g-checkout">Cobro</h2>
    <article class="at-ticket" aria-label="Total a pagar">
      <div class="at-ticket__part">
        <span class="at-eyebrow">${icon('bank')}Total a pagar con CoDi</span>
        <at-price centavos="18640" size="lg"></at-price>
        <span class="at-badge at-badge--waiting at-badge--live">Esperando tu pago</span>
      </div>
      <div class="at-ticket__part">
        <div class="at-ticket__row"><span>Productos</span><strong>4</strong></div>
        <div class="at-ticket__row"><span>Cobra</span><strong>Súper Al Tiro Demo</strong></div>
        <div class="at-ticket__row"><span>Referencia</span><strong>AT-7Q2K</strong></div>
        <p class="at-caption g-ticket-note">Autoriza el cobro en la app de tu banco. Te avisamos aquí en cuanto se acredite.</p>
      </div>
    </article>
    <button class="at-button at-button--primary at-button--block" type="button" data-toast="success">
      Ya pagué<span class="at-button__trail">${icon('arrow-right')}</span>
    </button>
  </section>

  <section class="g-section g-section--kit" aria-labelledby="g-kit">
    <h2 id="g-kit" class="at-eyebrow">Componentes</h2>

    <div class="g-group">
      <h3 class="g-label">Tipografía</h3>
      <h2>Revisa antes de pagar</h2>
      <h3>Frutas y verduras a granel</h3>
      <p>Escanea el código de cada producto. Si algo no se lee, escribe el número que aparece debajo de las barras.</p>
      <p class="at-caption">Precios con IVA incluido.</p>
    </div>

    <div class="g-group">
      <h3 class="g-label">Precios</h3>
      <div class="g-row g-row--prices">
        <at-price centavos="18640" size="lg"></at-price>
        <at-price centavos="2451"></at-price>
        <at-price centavos="129900"></at-price>
      </div>
    </div>

    <div class="g-group">
      <h3 class="g-label">Botones</h3>
      <div class="g-row">
        <button class="at-button at-button--secondary" type="button" data-toast="info">${icon('scan')}Escanear</button>
        <button class="at-button at-button--ink" type="button" data-toast="success">Pagar</button>
        <button class="at-button at-button--ghost" type="button" data-toast="info">Ver detalles</button>
      </div>
      <div class="g-row">
        <button class="at-button at-button--danger" type="button" data-toast="danger">Vaciar carrito</button>
        <button class="at-button at-button--primary" type="button" aria-busy="true">Enviando cobro</button>
      </div>
      <div class="g-row">
        <button class="at-icon-button at-icon-button--filled" type="button" aria-label="Encender linterna">${icon('flashlight')}</button>
        <button class="at-icon-button" type="button" aria-label="Cerrar">${icon('close')}</button>
        <button class="at-button" type="button" disabled>No disponible</button>
      </div>
    </div>

    <div class="g-group">
      <h3 class="g-label">Estados</h3>
      <div class="g-row">
        <span class="at-badge at-badge--brand">${icon('check')}Pagado</span>
        <span class="at-badge at-badge--waiting at-badge--live">Esperando pago</span>
        <span class="at-badge at-badge--danger">${icon('warning')}Cobro vencido</span>
        <span class="at-badge">${icon('offline')}Sin conexión</span>
      </div>
    </div>

    <div class="g-group">
      <h3 class="g-label">Vacío y cargando</h3>
      <div class="at-surface at-empty">
        <span class="at-empty__icon">${icon('scan')}</span>
        <h3>Tu carrito está vacío</h3>
        <p class="at-empty__body">Escanea el código de barras de tu primer producto para empezar.</p>
      </div>
      <div class="at-surface g-skeleton" aria-hidden="true">
        <span class="at-skeleton" style="inline-size: 2.75rem; block-size: 2.75rem; border-radius: var(--radius-pill)"></span>
        <span class="g-skeleton__lines">
          <span class="at-skeleton" style="block-size: 0.9rem; inline-size: 70%"></span>
          <span class="at-skeleton" style="block-size: 0.75rem; inline-size: 40%"></span>
        </span>
      </div>
    </div>
  </section>
</div>

<nav class="at-dock" aria-label="Resumen del carrito">
  <button class="at-scan-button" type="button" aria-label="Escanear producto" data-scan>${icon('scan')}</button>
  <span class="at-dock__summary">
    <span class="at-dock__count">4 productos</span>
    <at-price centavos="18640"></at-price>
  </span>
  <a class="at-button at-button--ink" href="#g-checkout">
    Pagar<span class="at-icon" style="--icon: var(--icon-arrow-right)" aria-hidden="true"></span>
  </a>
</nav>

<at-bottom-sheet>
  <dialog aria-labelledby="g-sheet-title">
    <h2 id="g-sheet-title">¿Llevas fruta o verdura?</h2>
    <p class="at-muted g-sheet-text">Las frutas y verduras se pesan en el área de empaque. El personal de apoyo las agrega a tu carrito.</p>
    <form method="dialog" class="g-sheet-actions">
      <button class="at-button at-button--primary at-button--block" value="ok">Entendido</button>
    </form>
  </dialog>
</at-bottom-sheet>
`;

const toasts = document.querySelector('at-toast-region');
const sheet = document.querySelector('at-bottom-sheet');
const newRow = root.querySelector<HTMLElement>('[data-new-row]');
const MESSAGES = {
  success: 'Pago recibido',
  info: 'Escanea con buena luz',
  danger: 'No pudimos leer el código',
};

root.addEventListener('click', (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>(
    '[data-toast], [data-sheet], [data-scan]',
  );
  if (!target) return;
  if (target.dataset['sheet'] !== undefined) return sheet?.show();
  if (target.dataset['scan'] !== undefined) {
    // Replay the "just scanned" highlight the way the cart will after a real scan.
    newRow?.classList.remove('at-row--new');
    void newRow?.offsetWidth;
    newRow?.classList.add('at-row--new');
    return toasts?.show('Leche agregada', { tone: 'success' });
  }
  const tone = target.dataset['toast'] as keyof typeof MESSAGES;
  toasts?.show(MESSAGES[tone], { tone });
});
