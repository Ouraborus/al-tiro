import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isValidEan13 } from './barcodes/ean13.js';
import { createServer } from './server.js';

type JsonObject = Record<string, unknown>;

function json(result: unknown): JsonObject {
  const content = (result as { content?: unknown }).content as { type?: string; text?: string }[] | undefined;
  const text = content?.find((item) => item.type === 'text')?.text ?? '{}';
  return JSON.parse(text) as JsonObject;
}

describe('Al Tiro MCP server (phase 1)', () => {
  let client: Client;
  let server: Server;

  beforeEach(async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    server = createServer();
    client = new Client({ name: 'mcp-test-client', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  });

  afterEach(async () => {
    await client.close();
    await server.close();
  });

  it('lists the three read-only markdown resources', async () => {
    const { resources } = await client.listResources();
    expect(resources.map((resource) => resource.uri)).toEqual([
      'al-tiro://docs/merchant-onboarding',
      'al-tiro://docs/codi-pey-requirements',
      'al-tiro://docs/al-tiro-model',
    ]);
    expect(resources.map((resource) => resource.name)).toEqual([
      'merchant-onboarding',
      'codi-pey-requirements',
      'al-tiro-model',
    ]);
    for (const resource of resources) expect(resource.mimeType).toBe('text/markdown');
  });

  it('reads the onboarding, CoDi/pey and model resources as markdown', async () => {
    const onboarding = await client.readResource({ uri: 'al-tiro://docs/merchant-onboarding' });
    const onboardingText = (onboarding.contents[0] as { text?: string }).text ?? '';
    expect(onboardingText).toContain('CLABE');
    expect(onboardingText).toContain('/alta');
    expect(onboardingText).toContain('5 días hábiles');
    expect(onboardingText).toMatch(/nunca los pide ni los acepta/i);

    const pey = await client.readResource({ uri: 'al-tiro://docs/codi-pey-requirements' });
    const peyText = (pey.contents[0] as { text?: string }).text ?? '';
    expect(peyText).toContain('portal.pey.mx');
    expect(peyText).toContain('whsec_');
    expect(peyText).toMatch(/no crea solicitudes de cobro/i);

    const model = await client.readResource({ uri: 'al-tiro://docs/al-tiro-model' });
    const modelText = (model.contents[0] as { text?: string }).text ?? '';
    expect(
      modelText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    ).toEqual([
      '# Modelo de Al Tiro',
      'Al Tiro cobra una tarifa mensual fija por tienda.',
      'No cobra comisión por ventas.',
    ]);
  });

  it('returns the es-MX onboarding prompt that guides store, CoDi/pey and catalog steps', async () => {
    const result = await client.getPrompt({ name: 'onboarding_checklist' });
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]?.role).toBe('user');
    const text = ((result.messages[0]?.content as { text?: string }).text ?? '').trim();
    expect(text).toMatch(/español de México, de tú/);
    expect(text).toContain('/alta');
    expect(text).toContain('/alta/pagos/:storeId');
    expect(text).toContain('CoDi');
    expect(text).toContain('pey');
    expect(text).toContain('validate_catalog');
    expect(text).toContain('generate_barcodes');
    expect(text).toMatch(/desde cero/i);
    expect(text).toMatch(/Nunca pidas, aceptes, guardes ni repitas API keys/i);
  });

  it('exposes exactly validate_catalog and generate_barcodes', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(['generate_barcodes', 'validate_catalog']);
    expect(tools).toHaveLength(2);
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.inputSchema.type).toBe('object');
    }
  });

  it('validates a catalog and returns valid rows plus row-numbered errors', async () => {
    const result = await client.callTool({
      name: 'validate_catalog',
      arguments: {
        rows: [
          { name: 'Leche entera 1 L', priceCentavos: 2650, barcode: '4006381333931' },
          { name: 'Agua 1 L', priceCentavos: 1200 },
          { name: '', priceCentavos: 12.5 },
          { name: 'Jabón', priceCentavos: 1900, barcode: '12345' },
        ],
      },
    });
    expect(result.isError).toBeFalsy();
    const payload = json(result);
    expect(payload['validCount']).toBe(2);
    expect(payload['invalidCount']).toBe(2);
    expect(payload['total']).toBe(4);
    expect(payload['validRows']).toEqual([
      { row: 1, name: 'Leche entera 1 L', priceCentavos: 2650, barcode: '4006381333931' },
      { row: 2, name: 'Agua 1 L', priceCentavos: 1200 },
    ]);
    const errors = payload['errors'] as { row: number; reasons: string[] }[];
    expect(errors.map((error) => error.row)).toEqual([3, 4]);
    expect(errors[0]?.reasons.join(' ')).toMatch(/name|price/i);
    expect(errors[1]?.reasons.join(' ')).toMatch(/barcode/i);
  });

  it('reports non-object catalog rows as row errors instead of throwing', async () => {
    const result = await client.callTool({
      name: 'validate_catalog',
      arguments: { rows: ['Leche', null, ['x', 1]] },
    });
    expect(result.isError).toBeFalsy();
    const payload = json(result);
    expect(payload['validCount']).toBe(0);
    expect(payload['errors']).toEqual([
      { row: 1, reasons: ['Row must be an object.'] },
      { row: 2, reasons: ['Row must be an object.'] },
      { row: 3, reasons: ['Row must be an object.'] },
    ]);
  });

  it('returns structured tool errors for invalid validate_catalog input', async () => {
    const notArray = await client.callTool({
      name: 'validate_catalog',
      arguments: { rows: 'not-an-array' },
    });
    expect(notArray.isError).toBe(true);
    expect(json(notArray)).toMatchObject({ error: 'invalid_input' });

    const missing = await client.callTool({ name: 'validate_catalog', arguments: {} });
    expect(missing.isError).toBe(true);
    expect(json(missing)).toMatchObject({ error: 'invalid_input' });
  });

  it('validates and never echoes a credential-like field', async () => {
    const secret = 'sk_live_do_not_store_123';
    const result = await client.callTool({
      name: 'validate_catalog',
      arguments: {
        rows: [{ name: 'Agua', priceCentavos: 1200, peyApiKey: secret }],
        apiKey: secret,
      },
    });
    expect(result.isError).toBe(true);
    expect(json(result)).toMatchObject({ error: 'credentials_not_accepted' });
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it('generates in-store EAN-13 codes and an SVG label sheet, keeping existing codes', async () => {
    const result = await client.callTool({
      name: 'generate_barcodes',
      arguments: {
        products: [
          { name: 'Agua 1 L', priceCentavos: 1200 },
          { name: 'Leche entera 1 L', priceCentavos: 2650, barcode: '4006381333931' },
        ],
      },
    });
    expect(result.isError).toBeFalsy();
    const payload = json(result);
    const assignedCodes = payload['assignedCodes'] as string[];
    expect(assignedCodes).toHaveLength(1);
    const assigned = assignedCodes[0] ?? '';
    expect(assigned).toMatch(/^20\d{11}$/);
    expect(isValidEan13(assigned)).toBe(true);

    const products = payload['products'] as {
      name: string;
      priceCentavos: number;
      code: string;
      assigned: boolean;
    }[];
    expect(products[0]).toMatchObject({
      name: 'Agua 1 L',
      priceCentavos: 1200,
      code: assigned,
      assigned: true,
    });
    expect(products[1]).toMatchObject({
      name: 'Leche entera 1 L',
      priceCentavos: 2650,
      code: '4006381333931',
      assigned: false,
    });

    const svg = payload['labelSheetSvg'] as string;
    expect(svg.startsWith('<svg ')).toBe(true);
    expect(svg).toContain('Agua 1 L');
    expect(svg).toContain('$12.00');
    expect(svg).toContain('$26.50');
    expect(svg).toContain(assigned);
    expect(svg).toContain('4006381333931');
  });

  it('never repeats existing or newly assigned codes', async () => {
    const result = await client.callTool({
      name: 'generate_barcodes',
      arguments: {
        products: [
          { name: 'Existente', priceCentavos: 100, barcode: '2000000000015' },
          { name: 'Nuevo A', priceCentavos: 200 },
          { name: 'Nuevo B', priceCentavos: 300 },
        ],
      },
    });
    expect(result.isError).toBeFalsy();
    const payload = json(result);
    const assignedCodes = payload['assignedCodes'] as string[];
    expect(assignedCodes).toHaveLength(2);
    expect(new Set(assignedCodes).size).toBe(2);
    expect(assignedCodes).not.toContain('2000000000015');
    for (const code of assignedCodes) {
      expect(code).toMatch(/^20\d{11}$/);
      expect(isValidEan13(code)).toBe(true);
    }
    expect(assignedCodes).toEqual(['2000000000022', '2000000000039']);
  });

  it('returns structured tool errors for invalid generate_barcodes input', async () => {
    for (const args of [
      { products: [] },
      { products: [{ name: 'Agua', priceCentavos: 12.5 }] },
      { products: [{ name: 'Agua', priceCentavos: 0 }] },
      { products: [{ name: 'Agua', priceCentavos: -10 }] },
      { products: [{ name: '', priceCentavos: 100 }] },
      { products: [{ name: 'Agua', priceCentavos: 100, barcode: '4006381333932' }] },
      {
        products: [
          { name: 'A', priceCentavos: 100, barcode: '4006381333931' },
          { name: 'B', priceCentavos: 100, barcode: '4006381333931' },
        ],
      },
      { products: [{ name: 'Agua', priceCentavos: 100, extra: true }] },
    ]) {
      const result = await client.callTool({ name: 'generate_barcodes', arguments: args });
      expect(result.isError).toBe(true);
      expect(json(result)).toMatchObject({ error: 'invalid_input' });
    }
  });

  it('rejects credentials on generate_barcodes without echoing them', async () => {
    const secret = 'whsec_super_secret_value';
    const result = await client.callTool({
      name: 'generate_barcodes',
      arguments: { products: [{ name: 'Agua', priceCentavos: 1200 }], webhookSecret: secret },
    });
    expect(result.isError).toBe(true);
    expect(json(result)).toMatchObject({ error: 'credentials_not_accepted' });
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it('never exposes personal data included in a catalog row', async () => {
    const result = await client.callTool({
      name: 'validate_catalog',
      arguments: {
        rows: [{ name: 'Agua', priceCentavos: 1200, shopperPhone: '5512345678', email: 'a@b.mx' }],
      },
    });
    expect(result.isError).toBeFalsy();
    expect(JSON.stringify(result)).not.toContain('5512345678');
    expect(JSON.stringify(result)).not.toContain('a@b.mx');
  });

  it('runs with no network access', async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (() => {
      calls += 1;
      throw new Error('network must not be used');
    }) as typeof fetch;
    try {
      const result = await client.callTool({
        name: 'generate_barcodes',
        arguments: { products: [{ name: 'Agua', priceCentavos: 1200 }] },
      });
      expect(result.isError).toBeFalsy();
      expect(calls).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
