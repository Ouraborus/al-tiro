#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ONBOARDING_CHECKLIST_PROMPT } from './prompts.js';
import { BUNDLED_RESOURCES } from './resources/content.js';
import { createServer } from './server.js';

async function main(): Promise<void> {
  const server = createServer({
    resources: BUNDLED_RESOURCES,
    prompt: ONBOARDING_CHECKLIST_PROMPT,
  });
  await server.connect(new StdioServerTransport());
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`al-tiro-mcp: ${message}\n`);
  process.exitCode = 1;
});
