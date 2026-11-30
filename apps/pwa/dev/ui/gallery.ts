/**
 * Development-only component gallery (`/dev/ui/`). Shows every primitive in context so the
 * design system can be reviewed on a real phone, in light and dark. Not shipped in the app build.
 */
import { defineElements, logoMarkSvg } from '../../src/ui';
import './gallery.css';

defineElements();

const icon = (name: string) =>
  `<span class="at-icon" style="--icon: var(--icon-${name})" aria-hidden="true"></span>`;

const root = document.getElementById('gallery');
if (!root) throw new Error('Missing #gallery');

root.innerHTML = `
<header class="g-top">
  <span class="at-wordmark">${logoMarkSvg}Al Tiro</span>
  <span class="at-badge at-badge--brand">${icon('store')}Súper Al Tiro Demo</span>
</header>

<section class="g-section" aria-labelledby="g-type">
  <h2 id="g-type" class="g-label">Tipografía</h2>
  <p class="at-display">Escanea, paga y sal.</p>
  <h1>Tu carrito</h1>
  <h2>Revisa antes de pagar</h2>
  <h3>Frutas y verduras a granel</h3>
  <p>Escanea el código de cada producto. Si algo no se lee, escribe el número que aparece debajo de las barras.</p>
  <p class="at-caption">Precios con IVA incluido.</p>
</section>

<section class="g-section" aria-labelledby="g-total">
  <h2 id="g-total" class="g-label">Total a pagar</h2>
  <div class="at-bezel">
    <div class="at-bezel__core g-total">
      <span class="at-muted">Total · 4 productos</span>
      <at-price centavos="18640" size="lg"></at-price>
      <span class="at-badge at-badge--waiting">${icon('clock')}Esperando tu pago</span>
    </div>
  </div>
</section>

<section class="g-section" aria-labelledby="g-cart">
  <h2 id="g-cart" class="g-label">Lista de productos</h2>
  <ul class="at-list at-surface">
    <li class="at-row">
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
      <span class="at-row__lead">${icon('scales')}</span>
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
        <span class="at-row__meta">Pesa tu fruta en el área de empaque</span>
      </span>
      <span class="at-row__trail"><at-price centavos="2100"></at-price></span>
    </li>
  </ul>
</section>

<section class="g-section" aria-labelledby="g-buttons">
  <h2 id="g-buttons" class="g-label">Botones</h2>
  <button class="at-button at-button--primary at-button--block" type="button" data-toast="success">
    Pagar $186.40<span class="at-button__trail">${icon('arrow-right')}</span>
  </button>
  <div class="g-row">
    <button class="at-button at-button--secondary" type="button" data-sheet>${icon('scan')}Escanear</button>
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
</section>

<section class="g-section" aria-labelledby="g-badges">
  <h2 id="g-badges" class="g-label">Estados</h2>
  <div class="g-row">
    <span class="at-badge at-badge--brand">${icon('check')}Pagado</span>
    <span class="at-badge at-badge--waiting">${icon('clock')}Esperando pago</span>
    <span class="at-badge at-badge--danger">${icon('warning')}Cobro vencido</span>
    <span class="at-badge">${icon('offline')}Sin conexión</span>
  </div>
</section>

<section class="g-section" aria-labelledby="g-empty">
  <h2 id="g-empty" class="g-label">Vacío y cargando</h2>
  <div class="at-surface at-empty">
    <span class="at-empty__icon">${icon('scan')}</span>
    <h3>Tu carrito está vacío</h3>
    <p class="at-empty__body">Escanea el código de barras de tu primer producto para empezar.</p>
    <button class="at-button at-button--secondary" type="button">${icon('scan')}Escanear producto</button>
  </div>
  <div class="at-surface g-skeleton" aria-hidden="true">
    <span class="at-skeleton" style="inline-size: 2.5rem; block-size: 2.5rem; border-radius: 999px"></span>
    <span class="g-skeleton__lines">
      <span class="at-skeleton" style="block-size: 0.9rem; inline-size: 70%"></span>
      <span class="at-skeleton" style="block-size: 0.75rem; inline-size: 40%"></span>
    </span>
  </div>
</section>

<at-bottom-sheet>
  <dialog aria-labelledby="g-sheet-title">
    <h2 id="g-sheet-title">¿Pesaste tu fruta?</h2>
    <p class="at-muted g-sheet-text">Las frutas y verduras se pesan en el área de empaque. El personal de apoyo las agrega a tu carrito.</p>
    <form method="dialog" class="g-sheet-actions">
      <button class="at-button at-button--primary at-button--block" value="ok">Entendido</button>
    </form>
  </dialog>
</at-bottom-sheet>
`;

const toasts = document.querySelector('at-toast-region');
const sheet = document.querySelector('at-bottom-sheet');
const MESSAGES = {
  success: 'Leche agregada',
  info: 'Escanea con buena luz',
  danger: 'No pudimos leer el código',
};

root.addEventListener('click', (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>('[data-toast], [data-sheet]');
  if (!target) return;
  if (target.dataset['sheet'] !== undefined) return sheet?.show();
  const tone = target.dataset['toast'] as keyof typeof MESSAGES;
  toasts?.show(MESSAGES[tone], { tone });
});
