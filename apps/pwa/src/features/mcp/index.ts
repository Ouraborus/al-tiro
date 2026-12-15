import { defineView, type FeatureDefinition } from '../../app/feature';
import { PATHS } from '../../app/paths';

/**
 * Public MCP server page (`/mcp`, #422): what the phase-1 stdio server does for a merchant, what
 * it never does and how to run it from the repository. Linked from the landing footer.
 */
export const mcpFeature: FeatureDefinition = {
  id: 'mcp',
  path: PATHS.mcp,
  order: 2,
  access: 'public',
  title: (strings) => strings.mcp.title,
  load: async () => {
    const [{ McpView }] = await Promise.all([import('./mcp-view'), import('./mcp.css')]);
    return defineView('at-mcp', McpView);
  },
};
