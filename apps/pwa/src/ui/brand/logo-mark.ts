/**
 * The Al Tiro mark: a scanner viewfinder holding a check — scan it, pay it, done.
 * Inline SVG so it follows the theme tokens. Decorative: pair it with the visible name.
 */
export const logoMarkSvg = `<svg class="at-wordmark__mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
  <rect width="32" height="32" rx="9" fill="var(--mark-bg, var(--color-brand))"/>
  <g fill="none" stroke="var(--mark-fg, var(--color-on-brand))" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
    <path d="M8 12V9.5A1.5 1.5 0 0 1 9.5 8H12M20 8h2.5A1.5 1.5 0 0 1 24 9.5V12M24 20v2.5a1.5 1.5 0 0 1-1.5 1.5H20M12 24H9.5A1.5 1.5 0 0 1 8 22.5V20"/>
    <path d="M11.5 16.4l3.1 3.1 6-6.6" stroke-width="2.7"/>
  </g>
</svg>`;
