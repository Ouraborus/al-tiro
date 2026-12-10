import * as z from 'zod/mini';
import { ENDPOINTS, type Endpoint } from './endpoints.js';
import { ErrorDto } from './schemas/errors.js';
import { MERCHANT_CSRF_HEADER, MERCHANT_SESSION_COOKIE } from './schemas/merchant.js';

const STATUS_BY_ERROR: Partial<Record<string, number>> = {
  'validation-failed': 400,
  'not-found': 404,
  'invalid-barcode': 422,
  unauthorized: 401,
  'invalid-credentials': 401,
  'rate-limited': 429,
  forbidden: 403,
  'identity-provider-unavailable': 503,
  'account-requires-password': 409,
  'entry-code-taken': 409,
  'email-taken': 409,
  'email-in-use': 409,
  'store-required': 400,
  'invalid-entry-code': 422,
  'invalid-webhook': 401,
  'store-not-found': 404,
  'session-not-found': 404,
  'product-not-found': 404,
  'line-not-found': 404,
  'checkout-not-found': 404,
  'receipt-not-found': 404,
  'session-expired': 410,
  /** A paid visit is not gone: 409 tells the client to keep the receipt (#292). */
  'visit-completed': 409,
  'receipt-not-ready': 409,
  'receipt-expired': 410,
  'checkout-in-progress': 409,
  'cart-locked': 409,
  'empty-cart': 409,
  'store-not-connected': 409,
  'payment-rejected': 402,
  'payment-provider-unavailable': 503,
  'invoicing-unavailable': 503,
  'invoicing-not-configured': 409,
  'invoicing-time-zone-locked': 409,
  'invoicing-issuer-rejected': 422,
  'certificate-invalid': 422,
  'certificate-rfc-mismatch': 422,
  'certificate-expired': 422,
  'certificate-revoked': 422,
  'payload-too-large': 413,
};

/** HTTP status for an error code (shared by the API and the OpenAPI document). */
export function statusForError(code: string): number {
  return STATUS_BY_ERROR[code] ?? 500;
}

const schema = (type: z.ZodMiniType): Record<string, unknown> => {
  const json = z.toJSONSchema(type, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
  delete json['$schema'];
  return json;
};

/**
 * The query object schema as OpenAPI `in: query` parameters. Query values always travel as
 * strings, so the JSON-Schema property (type, pattern, format, enum) is the correct shape.
 */
function queryParameters(query: z.ZodMiniType): Record<string, unknown>[] {
  const json = schema(query) as {
    properties?: Record<string, unknown>;
    required?: string[];
  };
  return Object.entries(json.properties ?? {}).map(([name, property]) => ({
    name,
    in: 'query',
    required: json.required?.includes(name) ?? false,
    schema: property,
  }));
}

/** Builds the OpenAPI 3.1 document from `ENDPOINTS`. Deterministic output. */
export function buildOpenApiDocument(): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [name, endpoint] of Object.entries(ENDPOINTS) as [string, Endpoint][]) {
    // Merchant, buyer, admin and staff endpoints accept either transport: the HttpOnly account
    // cookie used by the browser or the bearer token used by API clients, tests and the MCP server.
    // Anonymous operations (sign-up, sign-in) are how a credential is obtained: no security.
    const authenticated =
      !endpoint.anonymous &&
      (endpoint.audience === 'merchant' ||
        endpoint.audience === 'buyer' ||
        endpoint.audience === 'admin' ||
        endpoint.audience === 'staff');
    // A cookie-authenticated mutation must prove it is not a cross-site form (§ merchant session
    // transport): same-origin clients send the header, bearer clients do not need it. Anonymous
    // operations have no cookie to protect.
    const csrfProtected =
      !endpoint.anonymous &&
      (endpoint.audience === 'merchant' || endpoint.audience === 'buyer' || endpoint.audience === 'staff') &&
      endpoint.method !== 'GET';
    const parameters = [
      ...[...endpoint.path.matchAll(/\{(\w+)\}/g)].map(([, param]) => ({
        name: param,
        in: 'path',
        required: true,
        schema: { type: 'string' },
      })),
      ...(endpoint.query ? queryParameters(endpoint.query) : []),
      ...(csrfProtected
        ? [
            {
              name: MERCHANT_CSRF_HEADER,
              in: 'header',
              required: false,
              description:
                'Required with the value 1 when the merchant session comes from the cookie; not needed with a bearer token.',
              schema: { type: 'string', enum: ['1'] },
            },
          ]
        : []),
    ];

    const responses: Record<string, unknown> = {};
    if (endpoint.response) {
      responses[String(endpoint.successStatus ?? 200)] = {
        description: 'OK',
        content: { 'application/json': { schema: schema(endpoint.response) } },
      };
    } else if (endpoint.stream) {
      responses['200'] = {
        description: 'Event stream; each `data:` line is a JSON object with this schema',
        content: { 'text/event-stream': { schema: schema(endpoint.stream) } },
      };
    } else {
      responses['204'] = { description: 'Accepted' };
    }
    const byStatus = new Map<number, string[]>();
    for (const code of endpoint.errors) {
      const status = statusForError(code);
      byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
    }
    for (const [status, codes] of [...byStatus].sort(([a], [b]) => a - b)) {
      responses[String(status)] = {
        description: `Error: ${codes.join(', ')}`,
        content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
      };
    }

    const pathItem = (paths[endpoint.path] ??= {});
    pathItem[endpoint.method.toLowerCase()] = {
      operationId: name,
      summary: endpoint.summary,
      tags: [endpoint.audience],
      ...(parameters.length ? { parameters } : {}),
      ...(authenticated ? { security: [{ bearerAuth: [] }, { cookieAuth: [] }] } : {}),
      ...(endpoint.request
        ? {
            requestBody: {
              required: true,
              content: { 'application/json': { schema: schema(endpoint.request) } },
            },
          }
        : {}),
      responses,
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Al Tiro API',
      version: '0.1.0',
      description:
        'Self-checkout for CoDi merchants. Generated from packages/contracts — do not edit by hand (npm run openapi).',
    },
    tags: [
      { name: 'shopper', description: 'Used by the shopper PWA; the session id is the credential' },
      {
        name: 'buyer',
        description:
          'Used by the signed-in shopper; accepts the same cookie or bearer session as the merchant surface, but only a buyer account answers',
      },
      { name: 'staff', description: 'Used by store staff' },
      { name: 'provider', description: 'Called by the payment provider' },
      {
        name: 'merchant',
        description:
          'Used by the merchant dashboard; the HttpOnly cookie (browser) or a bearer session (API clients) is the credential. Cookies authenticate but mutations must also send the x-al-tiro-csrf header',
      },
      {
        name: 'admin',
        description:
          'Read-only platform operator; accepts the same cookie or bearer session as the merchant surface, but only an admin account answers',
      },
    ],
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer' },
        cookieAuth: {
          type: 'apiKey',
          in: 'cookie',
          name: MERCHANT_SESSION_COOKIE,
          description: 'HttpOnly, SameSite=Lax session cookie set by sign-in; JavaScript cannot read it.',
        },
      },
      schemas: { Error: schema(ErrorDto) },
    },
  };
}
