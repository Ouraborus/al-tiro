import { encode } from 'uqr';

const SVG = 'http://www.w3.org/2000/svg';

/**
 * Draws `text` as a QR code in SVG (one path, crisp at any size). Error correction M and a quiet
 * zone of 2 modules: enough for a phone screen read by another phone, or for a printed sign read
 * by a shopper at the door. Dark on white whatever the theme, because scanners read that best.
 */
export function renderQrSvg(text: string, label: string, className = 'at-qr'): SVGSVGElement {
  const { data, size } = encode(text, { ecc: 'M', border: 2 });
  let path = '';
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) path += `M${x} ${y}h1v1h-1z`;
    });
  });

  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  svg.setAttribute('shape-rendering', 'crispEdges');
  svg.classList.add(...className.split(' '));
  const background = document.createElementNS(SVG, 'rect');
  background.setAttribute('width', String(size));
  background.setAttribute('height', String(size));
  background.setAttribute('fill', '#ffffff');
  const modules = document.createElementNS(SVG, 'path');
  modules.setAttribute('d', path);
  modules.setAttribute('fill', '#0b1610');
  svg.append(background, modules);
  return svg;
}
