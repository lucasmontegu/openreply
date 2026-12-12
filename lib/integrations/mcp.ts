import { z } from "zod";
import { getCampaign, getCampaignStats, listCampaigns } from "./campaigns";
import { requireScope, type ServiceContext, type ServiceScope } from "./auth";
import { ApiError } from "./http";
import { listInstagramAccounts, listInstagramPosts } from "./instagram";

type ToolAnnotations = {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
};

export type McpToolDefinition = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  scope: ServiceScope;
  annotations: ToolAnnotations;
  input: z.ZodType;
  run: (context: ServiceContext, input: unknown) => unknown | Promise<unknown>;
};

/** Keeps each tool's handler typed while the shared table stores a common shape. */
function defineTool<S extends z.ZodType>(definition: {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  scope: ServiceScope;
  annotations: ToolAnnotations;
  input: S;
  run: (context: ServiceContext, input: z.output<S>) => unknown | Promise<unknown>;
}): McpToolDefinition {
  return {
    ...definition,
    run: (context, input) => definition.run(context, input as z.output<S>),
  };
}

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const idSchema = {
  type: "object",
  properties: { id: { type: "string", minLength: 1, maxLength: 100 } },
  required: ["id"],
  additionalProperties: false,
};
const idInput = z.object({ id: z.string().min(1).max(100) }).strict();
const emptyInput = z.object({}).strict();
const postsInput = z
  .object({
    instagramAccountId: z.string().min(1).max(100),
    limit: z.number().int().min(1).max(50).default(25),
  })
  .strict();

const tools: McpToolDefinition[] = [
  defineTool({
    name: "list_campaigns",
    description:
      "List up to 100 campaigns in this workspace; use get_campaign for complete settings and destination links.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    scope: "campaigns:read",
    annotations: readOnly,
    input: emptyInput,
    run: (context) => listCampaigns(context),
  }),
  defineTool({
    name: "get_campaign",
    description:
      "Read campaign settings and ordered destination links. Missing links are null, not invented.",
    inputSchema: idSchema,
    scope: "campaigns:read",
    annotations: readOnly,
    input: idInput,
    run: (context, { id }) => getCampaign(context, id),
  }),
  defineTool({
    name: "get_campaign_stats",
    description:
      "Read aggregate send outcomes and raw link requests, not recipient conversions.",
    inputSchema: idSchema,
    scope: "campaigns:read",
    annotations: readOnly,
    input: idInput,
    run: (context, { id }) => getCampaignStats(context, id),
  }),
  defineTool({
    name: "list_instagram_accounts",
    description:
      "List the Instagram accounts connected to this workspace, without tokens or provider identifiers.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    scope: "campaigns:read",
    annotations: readOnly,
    input: emptyInput,
    run: (context) => listInstagramAccounts(context),
  }),
  defineTool({
    name: "list_instagram_posts",
    description:
      "List recent Instagram posts with the campaigns already assigned to each one.",
    inputSchema: {
      type: "object",
      properties: {
        instagramAccountId: { type: "string", minLength: 1, maxLength: 100 },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 25 },
      },
      required: ["instagramAccountId"],
      additionalProperties: false,
    },
    scope: "campaigns:read",
    annotations: { ...readOnly, openWorldHint: true },
    input: postsInput,
    run: (context, { instagramAccountId, limit }) =>
      listInstagramPosts(context, { instagramAccountId, limit }),
  }),
];

export function listTools(context: ServiceContext) {
  if (!context.scopes.includes("campaigns:read")) return [];
  return tools
    .filter((tool) => context.scopes.includes(tool.scope))
    .map(({ name, description, inputSchema, annotations }) => ({
      name,
      description,
      inputSchema,
      annotations,
    }));
}

export async function callTool(context: ServiceContext, name: string, args: unknown) {
  requireScope(context, "campaigns:read");
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) throw new ApiError("Unknown tool", 404);
  requireScope(context, tool.scope);
  const input = tool.input.safeParse(args);
  if (!input.success) throw new ApiError("Invalid tool arguments");
  return tool.run(context, input.data);
}
