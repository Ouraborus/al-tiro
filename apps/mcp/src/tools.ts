import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { isValidEan13, issueInStoreCodes } from './barcodes/ean13.js';
import { renderLabelSheetSvg } from './barcodes/labels.js';
import { validateCatalog } from './catalog/validate-catalog.js';

export const TOOL_NAMES = ['validate_catalog', 'generate_barcodes'] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

const CREDENTIAL_KEY =
  /(?:api[-_ ]?key|secret|token|password|passcode|credential|authorization|bearer|clabe|private[-_ ]?key|pey[-_ ]?key|(?:^|[-_])key(?:$|[-_]))/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Finds credential-looking object keys anywhere in a tool argument tree, before anything else runs. */
export function containsCredentialKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some((item) => containsCredentialKey(item));
  if (!isRecord(value)) return false;
  return Object.entries(value).some(([key, item]) => CREDENTIAL_KEY.test(key) || containsCredentialKey(item));
}

function safeIssues(error: z.ZodError): { path: string; message: string }[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }));
}

function structuredSuccess(payload: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function structuredError(
  error: string,
  message: string,
  extra: Record<string, unknown> = {},
): CallToolResult {
  const payload = { error, message, ...extra };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

export function invalidInputError(issues: { path: string; message: string }[]): CallToolResult {
  return structuredError('invalid_input', 'The tool input is invalid.', { issues });
}

export const credentialsError = (): CallToolResult =>
  structuredError(
    'credentials_not_accepted',
    'Credentials are never accepted by this server. Capture API keys and webhook secrets only in Al Tiro.',
  );

export const validateCatalogInputSchema = z
  .object({
    rows: z.array(z.unknown()).max(1000),
  })
  .strict();

const productSchema = z
  .object({
    name: z
      .string()
      .refine(
        (name) => name.trim().length > 0 && name.trim().length <= 80,
        'Name is required and must be 80 characters or fewer.',
      ),
    priceCentavos: z
      .number()
      .int()
      .positive()
      .refine((price) => Number.isSafeInteger(price), 'Price must be a safe integer in centavos.'),
    barcode: z.string().nullable().optional(),
  })
  .strict();

export const generateBarcodesInputSchema = z
  .object({
    products: z.array(productSchema).min(1).max(1000),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Map<string, number>();
    value.products.forEach((product, index) => {
      const barcode = product.barcode;
      if (typeof barcode !== 'string') return;
      if (!isValidEan13(barcode)) {
        ctx.addIssue({
          code: 'custom',
          path: ['products', index, 'barcode'],
          message: 'Barcode must be a valid EAN-13 code with a correct check digit.',
        });
      }
      const first = seen.get(barcode);
      if (first !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['products', index, 'barcode'],
          message: `Duplicate barcode in product list (already used by row ${first + 1}).`,
        });
      } else {
        seen.set(barcode, index);
      }
    });
  });

type CatalogInput = z.infer<typeof validateCatalogInputSchema>;
type BarcodesInput = z.infer<typeof generateBarcodesInputSchema>;

function validateCatalogTool(input: CatalogInput): CallToolResult {
  const report = validateCatalog(input.rows);
  const validRows: Record<string, unknown>[] = [];
  const errors: { row: number; reasons: string[] }[] = [];

  report.rows.forEach((result) => {
    const row = input.rows[result.index];
    if (result.status === 'valid' && isRecord(row)) {
      const valid: Record<string, unknown> = {
        row: result.index + 1,
        name: row['name'],
        priceCentavos: row['priceCentavos'],
      };
      if (typeof row['barcode'] === 'string') valid['barcode'] = row['barcode'];
      validRows.push(valid);
    } else {
      errors.push({ row: result.index + 1, reasons: result.reasons });
    }
  });

  return structuredSuccess({
    validRows,
    errors,
    total: input.rows.length,
    validCount: report.validCount,
    invalidCount: report.invalidCount,
  });
}

function generateBarcodesTool(input: BarcodesInput): CallToolResult {
  const existingBarcodes = input.products
    .map((product) => product.barcode)
    .filter((barcode): barcode is string => typeof barcode === 'string');
  const missingCount = input.products.filter((product) => typeof product.barcode !== 'string').length;
  const issued = issueInStoreCodes(existingBarcodes, missingCount);
  let issuedIndex = 0;

  const products = input.products.map((product, index) => {
    const existing = typeof product.barcode === 'string' ? product.barcode : undefined;
    const code = existing ?? issued[issuedIndex] ?? '';
    if (existing === undefined) issuedIndex += 1;
    return {
      row: index + 1,
      name: product.name,
      priceCentavos: product.priceCentavos,
      code,
      assigned: existing === undefined,
    };
  });

  const labelSheetSvg = renderLabelSheetSvg(
    products.map(({ name, priceCentavos, code }) => ({ name, priceCentavos, code })),
  );

  return structuredSuccess({
    products,
    codes: products.map((product) => product.code),
    assignedCodes: products.filter((product) => product.assigned).map((product) => product.code),
    labelSheetSvg,
  });
}

function runTool(name: string, rawArgs: unknown): CallToolResult {
  if (name !== 'validate_catalog' && name !== 'generate_barcodes') {
    return structuredError('unknown_tool', `Unknown tool: ${name}`);
  }
  if (containsCredentialKey(rawArgs)) return credentialsError();

  if (name === 'validate_catalog') {
    const parsed = validateCatalogInputSchema.safeParse(rawArgs);
    if (!parsed.success) return invalidInputError(safeIssues(parsed.error));
    return validateCatalogTool(parsed.data);
  }

  const parsed = generateBarcodesInputSchema.safeParse(rawArgs);
  if (!parsed.success) return invalidInputError(safeIssues(parsed.error));
  return generateBarcodesTool(parsed.data);
}

/** Runs a tool, converting every expected failure (and any unexpected error) into a structured MCP tool error. */
export function executeTool(name: string, rawArgs: unknown): CallToolResult {
  try {
    return runTool(name, rawArgs);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected tool failure.';
    return structuredError('tool_failed', message);
  }
}

const withoutSchema = (schema: z.ZodType): Record<string, unknown> => {
  const json = z.toJSONSchema(schema) as Record<string, unknown>;
  delete json['$schema'];
  return json;
};

export interface ToolDefinition {
  readonly name: ToolName;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations: {
    readonly title: string;
    readonly readOnlyHint: true;
    readonly destructiveHint: false;
    readonly idempotentHint: true;
    readonly openWorldHint: false;
  };
}

export const TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  {
    name: 'validate_catalog',
    title: 'Validar catálogo',
    description:
      'Validates catalog rows as JSON: name, price in integer centavos (priceCentavos) and optional EAN-13 barcode. Returns the valid rows and errors with 1-based row numbers.',
    inputSchema: withoutSchema(validateCatalogInputSchema),
    annotations: {
      title: 'Validar catálogo',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'generate_barcodes',
    title: 'Generar códigos de barras',
    description:
      'Assigns in-store EAN-13 codes (prefix 20) to products without a barcode, keeps and checks existing EAN-13 barcodes, and returns the assigned codes plus a printable SVG label sheet as text. Prices are integer centavos (priceCentavos).',
    inputSchema: withoutSchema(generateBarcodesInputSchema),
    annotations: {
      title: 'Generar códigos de barras',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];
