import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BUNDLED_RESOURCES } from './resources/content.js';
import { ONBOARDING_CHECKLIST_PROMPT } from './prompts.js';
import { TOOL_DEFINITIONS, TOOL_NAMES } from './tools.js';

const SRC = fileURLToPath(new URL('.', import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });
}

const FILES = sourceFiles(SRC).map((path) => ({
  path: relative(SRC, path),
  content: readFileSync(path, 'utf8'),
}));

const read = (name: string): string => FILES.find((file) => file.path === name)?.content ?? '';

describe('MCP hard boundaries', () => {
  it('exposes exactly the two phase-1 tools, with no charge, credential or shopper tool', () => {
    expect([...TOOL_NAMES]).toEqual(['validate_catalog', 'generate_barcodes']);
    expect(TOOL_DEFINITIONS.map((tool) => tool.name)).toEqual([...TOOL_NAMES]);
    for (const tool of TOOL_DEFINITIONS) {
      expect(tool.name).not.toMatch(/charge|codi|payment|refund|checkout|key|secret/i);
      expect(tool.description).not.toMatch(
        /create.*charge|read.*charge|cobr[oa]|shopper|tel[eé]fono|correo personal/i,
      );
    }
  });

  it('declares no credential, shopper or charge arguments in tool schemas', () => {
    const serialized = JSON.stringify(TOOL_DEFINITIONS.map((tool) => tool.inputSchema));
    for (const forbidden of [
      'apiKey',
      'peyApiKey',
      'webhookSecret',
      'password',
      'token',
      'credential',
      'shopper',
      'customer',
      'phone',
      'email',
      'clabe',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('never asks for credentials in resources or prompt, and forbids sharing them', () => {
    const texts = [...BUNDLED_RESOURCES.map((resource) => resource.text), ONBOARDING_CHECKLIST_PROMPT.text];
    expect(texts.some((text) => /nunca (?:los )?pide|no los compartas/i.test(text))).toBe(true);
    const prompt = ONBOARDING_CHECKLIST_PROMPT.text;
    expect(prompt).toMatch(/Nunca pidas, aceptes, guardes ni repitas API keys/i);
    for (const text of texts) {
      expect(text).not.toMatch(/comparte tu (?:api key|contraseña|secreto)/i);
      expect(text).not.toMatch(/mándame tu (?:api key|clabe|contraseña)/i);
    }
  });

  it('has no network imports or network calls in its sources', () => {
    const networkImport =
      /from\s+['"](?:node:)?(?:http|https|http2|net|tls|dgram|dns)(?:\/[^'"]*)?['"]|from\s+['"](?:axios|node-fetch|got|undici|ws|cross-fetch)['"]/;
    for (const file of FILES) {
      expect(file.content, file.path).not.toMatch(networkImport);
      expect(file.content, file.path).not.toMatch(
        /\bfetch\s*\(|XMLHttpRequest|new\s+WebSocket|http\.request|https\.request/,
      );
      expect(file.content, file.path).not.toContain('api.pey.mx');
    }
  });

  it('does not log requests or tool inputs', () => {
    for (const file of FILES) {
      if (file.path === 'main.ts') continue;
      expect(file.content, file.path).not.toMatch(/console\.(?:log|info|warn|error|debug)/);
      expect(file.content, file.path).not.toMatch(/process\.stdout/);
    }
  });

  it('has no dependency on the API internals or database', () => {
    for (const file of FILES) {
      expect(file.content, file.path).not.toMatch(
        /from\s+['"][^'"]*apps\/api|@al-tiro\/api|node:sqlite|better-sqlite3/,
      );
    }
  });

  it('keeps the Al Tiro model resource to the flat fee and no commission only', () => {
    const model = BUNDLED_RESOURCES.find((resource) => resource.name === 'al-tiro-model');
    expect(
      model?.text
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    ).toEqual([
      '# Modelo de Al Tiro',
      'Al Tiro cobra una tarifa mensual fija por tienda.',
      'No cobra comisión por ventas.',
    ]);
    expect(model?.text).not.toMatch(/\$\d|%/);
  });

  it('does not contain hard-coded secrets in its sources', () => {
    for (const file of FILES) {
      expect(file.content, file.path).not.toMatch(/whsec_[A-Za-z0-9]{8,}/);
      expect(file.content, file.path).not.toMatch(/Bearer\s+[A-Za-z0-9._-]{16,}/);
    }
    expect(read('main.ts')).not.toMatch(/PEY_API_KEY|PEY_WEBHOOK_SECRET/);
  });
});
