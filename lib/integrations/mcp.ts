import { z } from "zod";
import {
  createCampaignMcpSchema,
  createCampaignTool,
  setCampaignStatusMcpSchema,
  setCampaignStatusTool,
  updateCampaignMcpSchema,
  updateCampaignTool,
} from "./campaign-tools";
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

const linkListSchema = {
  type: "array",
  items: {
    type: "object",
    properties: {
      url: {
        type: "string",
        format: "uri",
        pattern: "^https?://",
        maxLength: 2048,
      },
      label: { type: "string", minLength: 1, maxLength: 20 },
    },
    required: ["url"],
    additionalProperties: false,
  },
};
const writeProperties = {
  instagramAccountId: { type: "string", minLength: 1, maxLength: 100 },
  name: { type: "string", minLength: 1, maxLength: 100 },
  goal: { type: "string", minLength: 1, maxLength: 120 },
  postScope: { type: "string", enum: ["specific", "any", "next_reel"] },
  postId: { type: "string", minLength: 1, maxLength: 100 },
  postUrl: {
    type: "string",
    format: "uri",
    pattern: "^https?://",
    maxLength: 2048,
  },
  keywords: {
    type: "array",
    items: { type: "string", minLength: 1, maxLength: 50 },
    maxItems: 10,
  },
  matchAnyWord: { type: "boolean" },
  wholeWordMatch: { type: "boolean" },
  dmTriggerEnabled: { type: "boolean" },
  dmMessage: { type: "string", minLength: 1, maxLength: 1000 },
  deliveryMode: { type: "string", enum: ["click_to_reveal", "direct"] },
  openingDmMessage: { type: "string", minLength: 1, maxLength: 640 },
  openingDmButtonLabel: { type: "string", minLength: 1, maxLength: 20 },
  openingDmReadFallback: { type: "boolean" },
  links: linkListSchema,
  requireFollow: { type: "boolean" },
  followPromptMessage: { type: "string", minLength: 1, maxLength: 1000 },
  followPromptButtonLabel: { type: "string", minLength: 1, maxLength: 20 },
  followUpEnabled: { type: "boolean" },
  followUpMessage: { type: "string", minLength: 1, maxLength: 1000 },
  followUpDelayMinutes: { type: "integer", minimum: 0, maximum: 1440 },
  publicReplyEnabled: { type: "boolean" },
  publicReplyMessages: {
    type: "array",
    items: { type: "string", minLength: 1, maxLength: 1000 },
    maxItems: 10,
  },
  isActive: { type: "boolean" },
  defaultLocale: { type: "string", enum: ["es", "en"] },
};
const createCampaignInputSchema = {
  type: "object",
  properties: {
    ...writeProperties,
    matchAnyWord: { ...writeProperties.matchAnyWord, default: false },
    wholeWordMatch: { ...writeProperties.wholeWordMatch, default: true },
    dmTriggerEnabled: { ...writeProperties.dmTriggerEnabled, default: false },
    openingDmReadFallback: {
      ...writeProperties.openingDmReadFallback,
      default: true,
    },
    requireFollow: { ...writeProperties.requireFollow, default: false },
    followUpEnabled: { ...writeProperties.followUpEnabled, default: false },
    followUpDelayMinutes: {
      ...writeProperties.followUpDelayMinutes,
      default: 0,
    },
    publicReplyEnabled: {
      ...writeProperties.publicReplyEnabled,
      default: false,
    },
    publicReplyMessages: {
      ...writeProperties.publicReplyMessages,
      default: [],
    },
    isActive: { ...writeProperties.isActive, default: true },
    defaultLocale: { ...writeProperties.defaultLocale, default: "es" },
  },
  required: [
    "instagramAccountId",
    "name",
    "dmMessage",
    "postScope",
    "deliveryMode",
  ],
  additionalProperties: false,
};
const updateCampaignInputSchema = {
  type: "object",
  properties: {
    id: { type: "string", minLength: 1, maxLength: 100 },
    ...writeProperties,
  },
  required: ["id"],
  additionalProperties: false,
};
const setCampaignStatusInputSchema = {
  type: "object",
  properties: {
    id: { type: "string", minLength: 1, maxLength: 100 },
    isActive: { type: "boolean" },
  },
  required: ["id", "isActive"],
  additionalProperties: false,
};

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
  defineTool({
    name: "create_campaign",
    description:
      "Create a comment-to-DM campaign. isActive defaults to true: the campaign starts replying to comments immediately. Pass false to create it paused. deliveryMode click_to_reveal keeps the link behind an opening DM button; direct sends the link in the first reply. DM keyword triggers always reply directly. defaultLocale defaults to 'es' (Spanish) and also accepts 'en' for the default copy. Call list_campaigns before retrying after a timeout to avoid duplicates, and get postId from list_instagram_posts.",
    inputSchema: createCampaignInputSchema,
    scope: "campaigns:write",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    input: createCampaignMcpSchema,
    run: (context, input) => createCampaignTool(context, input),
  }),
  defineTool({
    name: "update_campaign",
    description:
      "Update only the fields you send. Sending links replaces the whole list: kept positions keep their slug and clicks, and removed links delete their clicks (LinkClick cascade). deliveryMode direct clears the opening DM texts. DM keyword triggers always reply directly. defaultLocale defaults to 'es' (Spanish) and also accepts 'en' for the default copy.",
    inputSchema: updateCampaignInputSchema,
    scope: "campaigns:write",
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: updateCampaignMcpSchema,
    run: (context, input) => updateCampaignTool(context, input),
  }),
  defineTool({
    name: "set_campaign_status",
    description:
      "Pause (isActive false) or resume (isActive true) a campaign. Repeating the current state changes nothing and reports changed false.",
    inputSchema: setCampaignStatusInputSchema,
    scope: "campaigns:write",
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    input: setCampaignStatusMcpSchema,
    run: (context, input) => setCampaignStatusTool(context, input),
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
