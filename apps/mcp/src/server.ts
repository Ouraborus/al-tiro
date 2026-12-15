import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ErrorCode,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { ONBOARDING_CHECKLIST_PROMPT, type PromptDocument } from './prompts.js';
import { BUNDLED_RESOURCES, type ResourceDocument } from './resources/content.js';
import { executeTool, TOOL_DEFINITIONS, TOOL_NAMES } from './tools.js';

export interface ServerDeps {
  readonly resources?: readonly ResourceDocument[];
  readonly prompt?: PromptDocument;
  readonly serverInfo?: { readonly name: string; readonly version: string };
}

/**
 * Builds the pure Al Tiro MCP server (phase 1). It has no I/O of its own: resources are static
 * markdown, tools are pure functions, and it accepts no credentials and makes no network calls.
 * Composition (stdio transport, process lifecycle) stays in `main.ts`.
 */
export function createServer(deps: ServerDeps = {}): Server {
  const resources = deps.resources ?? BUNDLED_RESOURCES;
  const prompt = deps.prompt ?? ONBOARDING_CHECKLIST_PROMPT;
  const serverInfo = deps.serverInfo ?? { name: 'al-tiro-mcp', version: '0.1.0' };
  const resourceByUri = new Map(resources.map((resource) => [resource.uri, resource]));

  const server = new Server(serverInfo, {
    capabilities: {
      resources: {},
      prompts: {},
      tools: {},
    },
  });

  server.setRequestHandler(ListResourcesRequestSchema, () => ({
    resources: resources.map((resource) => ({
      uri: resource.uri,
      name: resource.name,
      title: resource.title,
      description: resource.description,
      mimeType: resource.mimeType,
    })),
  }));

  server.setRequestHandler(ReadResourceRequestSchema, (request) => {
    const resource = resourceByUri.get(request.params.uri);
    if (resource === undefined) {
      throw new McpError(ErrorCode.InvalidParams, `Resource not found: ${request.params.uri}`);
    }
    return {
      contents: [
        {
          uri: resource.uri,
          mimeType: resource.mimeType,
          text: resource.text,
        },
      ],
    };
  });

  server.setRequestHandler(ListPromptsRequestSchema, () => ({
    prompts: [
      {
        name: prompt.name,
        title: prompt.title,
        description: prompt.description,
      },
    ],
  }));

  server.setRequestHandler(GetPromptRequestSchema, (request) => {
    if (request.params.name !== prompt.name) {
      throw new McpError(ErrorCode.InvalidParams, `Prompt not found: ${request.params.name}`);
    }
    return {
      description: prompt.description,
      messages: [
        {
          role: 'user' as const,
          content: { type: 'text' as const, text: prompt.text },
        },
      ],
    };
  });

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: TOOL_DEFINITIONS.map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: tool.annotations,
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, (request) => {
    if (!(TOOL_NAMES as readonly string[]).includes(request.params.name)) {
      return executeTool(request.params.name, {});
    }
    return executeTool(request.params.name, request.params.arguments ?? {});
  });

  return server;
}
