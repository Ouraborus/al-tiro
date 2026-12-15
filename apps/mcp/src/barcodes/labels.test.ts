import { describe, expect, it } from 'vitest';
import { renderLabelSheetSvg } from './labels.js';

const LABEL = { name: 'Leche entera 1 L', priceCentavos: 2650, code: '4006381333931' };

interface DrawnModule {
  readonly index: number;
  readonly guard: boolean;
  readonly height: number;
}

function drawnModules(svg: string): DrawnModule[] {
  return [...svg.matchAll(/<rect\b[^>]*>/g)]
    .map((match) => match[0])
    .filter((tag) => tag.includes('data-module='))
    .map((tag) => ({
      index: Number(/data-module="(\d+)"/.exec(tag)?.[1]),
      guard: /class="[^"]*\bguard\b[^"]*"/.test(tag),
      height: Number(/height="([^"]+)"/.exec(tag)?.[1]),
    }));
}

describe('renderLabelSheetSvg', () => {
  it('renders a printable A4 SVG sheet with name, Money price and code', () => {
    const svg = renderLabelSheetSvg([LABEL]);
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('width="210mm"');
    expect(svg).toContain('height="297mm"');
    expect(svg).toContain('viewBox="0 0 210 297"');
    expect(svg).toContain('Leche entera 1 L');
    expect(svg).toContain('$26.50');
    expect(svg).toContain('4006381333931');
  });

  it('formats centavos exactly through Money', () => {
    const svg = renderLabelSheetSvg([
      { name: 'Chicle', priceCentavos: 5, code: '2000000000015' },
      { name: 'Canasta', priceCentavos: 123456, code: '2000000000022' },
    ]);
    expect(svg).toContain('$0.05');
    expect(svg).toContain('$1234.56');
    expect(svg).not.toContain('0.050000');
  });

  it('draws the standard 95-module L/G/R pattern with longer guard bars', () => {
    const modules = drawnModules(renderLabelSheetSvg([LABEL]));
    const expectedOn = [
      0, 2, 6, 7, 9, 11, 14, 15, 16, 18, 20, 21, 22, 23, 25, 26, 27, 28, 30, 34, 37, 39, 40, 43, 44, 46, 48,
      50, 55, 57, 62, 64, 69, 71, 72, 73, 75, 78, 83, 85, 86, 89, 90, 92, 94,
    ];
    expect(modules.map((module) => module.index)).toEqual(expectedOn);
    const guardIndices = new Set([0, 1, 2, 45, 46, 47, 48, 49, 92, 93, 94]);
    for (const module of modules) {
      expect(module.guard).toBe(guardIndices.has(module.index));
      expect(module.height).toBe(module.guard ? 26 : 22);
    }
  });

  it('escapes XML in names', () => {
    const name = 'Leche <grande> & "rica" \'1L\'';
    const svg = renderLabelSheetSvg([{ ...LABEL, name }]);
    expect(svg).toContain('Leche &lt;grande&gt; &amp; &quot;rica&quot; &apos;1L&apos;');
    expect(svg).not.toContain('<grande>');
  });

  it('lays labels out on a grid', () => {
    const svg = renderLabelSheetSvg([
      LABEL,
      { name: 'Jabon', priceCentavos: 1900, code: '7509990000012' },
      { name: 'Atun', priceCentavos: 2400, code: '2000000000015' },
    ]);
    const transforms = [...svg.matchAll(/<g class="label" transform="translate\(([^)]+)\)"/g)].map(
      (match) => match[1],
    );
    expect(transforms).toHaveLength(3);
    expect(new Set(transforms).size).toBe(3);
  });

  it('returns an empty A4 sheet for no labels', () => {
    const svg = renderLabelSheetSvg([]);
    expect(svg).toContain('height="297mm"');
    expect(svg).not.toContain('class="label"');
  });

  it('rejects invalid barcodes and invalid centavos', () => {
    expect(() => renderLabelSheetSvg([{ ...LABEL, code: '4006381333932' }])).toThrow();
    expect(() => renderLabelSheetSvg([{ ...LABEL, code: 'abc' }])).toThrow();
    expect(() => renderLabelSheetSvg([{ ...LABEL, priceCentavos: -1 }])).toThrow();
    expect(() => renderLabelSheetSvg([{ ...LABEL, priceCentavos: 12.5 }])).toThrow();
  });
});
