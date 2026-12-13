import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, redis } = vi.hoisted(() => {
  const mockPrisma = {
    serviceKey: { findUnique: vi.fn(), update: vi.fn() },
    workspace: { findUnique: vi.fn() },
    instagramAccount: { findFirst: vi.fn() },
    automation: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
    },
    trackedLink: {
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    $transaction: vi.fn(),
  };
  return { mockPrisma, redis: { eval: vi.fn() } };
});

vi.mock("@/lib/db/client", () => ({ prisma: mockPrisma }));
vi.mock("ioredis", () => ({
  default: class {
    status = "ready";
    eval = redis.eval;
    listenerCount() {
      return 1;
    }
  },
}));

import { callTool, listTools } from "../lib/integrations/mcp";
import { POST as mcp } from "../app/api/mcp/route";

const token = `orp_${"a".repeat(43)}`;
const readKey = {
  id: "key",
  workspaceId: "workspace",
  scopes: ["campaigns:read"],
  expiresAt: new Date("2099-01-01"),
  revokedAt: null,
};
const writeKey = { ...readKey, scopes: ["campaigns:read", "campaigns:write"] };
const readContext = {
  workspaceId: "workspace",
  keyId: "key",
  scopes: ["campaigns:read"],
};
const writeContext = {
  ...readContext,
  scopes: ["campaigns:read", "campaigns:write"],
};
const READ_INSTRUCTIONS =
  "Read-only and workspace-scoped. No tool can modify campaigns or send messages.";
const WRITE_INSTRUCTIONS =
  "Workspace-scoped. Write tools can create, edit, pause and resume campaigns; no tool deletes campaigns or sends messages directly.";
const READ_TOOLS = [
  "list_campaigns",
  "get_campaign",
  "get_campaign_stats",
  "list_instagram_accounts",
  "list_instagram_posts",
];
const WRITE_TOOLS = ["create_campaign", "update_campaign", "set_campaign_status"];

const headers = {
  authorization: `Bearer ${token}`,
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
};
const request = (body: unknown) =>
  new Request("https://example.test/api/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
const rpc = (id: number, method: string, params?: unknown) =>
  request({ jsonrpc: "2.0", id, method, params });
const initialize = (id = 1) =>
  rpc(id, "initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
const callRpc = (id: number, name: string, args: unknown) =>
  rpc(id, "tools/call", { name, arguments: args });

async function rpcResult(response: Response) {
  const body = await response.json();
  return body.result;
}

/** A stored campaign row shaped like the `getCampaign` projection. */
function campaignRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "campaign_1",
    name: "Launch",
    goal: null,
    instagramAccountId: "account_1",
    isActive: true,
    postId: "post_1",
    postUrl: null,
    pendingNextReel: false,
    matchAnyPost: false,
    keywords: ["guide"],
    matchAnyWord: false,
    dmMessage: "Here is the link",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    wholeWordMatch: true,
    dmTriggerEnabled: false,
    openingDmEnabled: false,
    openingDmMessage: null,
    openingDmButtonLabel: null,
    openingDmReadFallback: true,
    linkButtonLabel: null,
    requireFollow: false,
    followPromptMessage: null,
    followPromptButtonLabel: null,
    followUpEnabled: false,
    followUpMessage: null,
    followUpDelayMinutes: 0,
    publicReplyEnabled: false,
    publicReplyMessage: null,
    publicReplyMessages: [],
    trackedLinks: [],
    _count: { trackedLinks: 0 },
    ...overrides,
  };
}

/** The row a just-created campaign would be read back as. */
function rowFromCreate(data: Record<string, unknown>) {
  const creates =
    (
      data.trackedLinks as
        | { create?: { destinationUrl: string; label: string; position: number }[] }
        | undefined
    )?.create ?? [];
  return campaignRow({
    ...data,
    trackedLinks: creates.map((link) => ({
      destinationUrl: link.destinationUrl,
      label: link.label,
      position: link.position,
    })),
  });
}

function createArgs(overrides: Record<string, unknown> = {}) {
  return {
    instagramAccountId: "account_1",
    name: "Launch",
    postScope: "specific",
    postId: "post_1",
    keywords: ["guide"],
    dmMessage: "Here is the link",
    deliveryMode: "click_to_reveal",
    links: [{ url: "https://lucasmontegu.com/guide" }],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("REDIS_URL", "redis://localhost:6379");
  vi.stubEnv("NEXTAUTH_URL", "https://example.test");
  mockPrisma.serviceKey.findUnique.mockResolvedValue(readKey);
  mockPrisma.serviceKey.update.mockResolvedValue(readKey);
  redis.eval.mockResolvedValue(1);
  mockPrisma.workspace.findUnique.mockResolvedValue({ id: "workspace" });
  mockPrisma.instagramAccount.findFirst.mockResolvedValue({ id: "account_1" });
  mockPrisma.automation.create.mockImplementation(async ({ data }) => ({
    id: "campaign_1",
    ...data,
  }));
  mockPrisma.automation.update.mockImplementation(async ({ data }) => ({
    id: "campaign_1",
    ...data,
  }));
  mockPrisma.automation.findFirst.mockImplementation(async () =>
    rowFromCreate(mockPrisma.automation.create.mock.calls[0][0].data)
  );
  mockPrisma.automation.findMany.mockResolvedValue([]);
  mockPrisma.$transaction.mockImplementation(
    async (callback: (tx: unknown) => unknown) => callback(mockPrisma)
  );
  mockPrisma.trackedLink.findMany.mockResolvedValue([]);
});

describe("tool advertisement by scope", () => {
  it("advertises exactly the five read tools to a read-only key", () => {
    const tools = listTools(readContext);
    expect(tools.map((tool) => tool.name)).toEqual(READ_TOOLS);
    expect(tools.every((tool) => tool.annotations.readOnlyHint)).toBe(true);
  });

  it("adds the three write tools with explicit annotations for a write key", () => {
    const tools = listTools(writeContext);
    expect(tools.map((tool) => tool.name)).toEqual([...READ_TOOLS, ...WRITE_TOOLS]);
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
    expect(byName.create_campaign.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(byName.update_campaign.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(byName.set_campaign_status.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(byName.create_campaign.inputSchema).toMatchObject({
      additionalProperties: false,
      required: ["instagramAccountId", "name", "dmMessage", "postScope", "deliveryMode"],
      properties: { defaultLocale: { type: "string", enum: ["es", "en"] } },
    });
    expect(byName.update_campaign.inputSchema).toMatchObject({
      additionalProperties: false,
      required: ["id"],
    });
  });

  it("declares http(s)-only URLs in the write input schemas", () => {
    const tools = Object.fromEntries(
      listTools(writeContext).map((tool) => [tool.name, tool])
    );
    const urlSchema = {
      type: "string",
      format: "uri",
      pattern: "^https?://",
      maxLength: 2048,
    };
    for (const name of ["create_campaign", "update_campaign"]) {
      expect(tools[name].inputSchema).toMatchObject({
        properties: {
          postUrl: urlSchema,
          links: { items: { properties: { url: urlSchema } } },
        },
      });
    }
  });

  it("describes read-only capabilities and lists five tools over JSON-RPC", async () => {
    expect((await rpcResult(await mcp(initialize()))).instructions).toBe(READ_INSTRUCTIONS);
    expect((await rpcResult(await mcp(rpc(2, "tools/list")))).tools).toHaveLength(5);
  });

  it("describes write capabilities and lists eight tools over JSON-RPC", async () => {
    mockPrisma.serviceKey.findUnique.mockResolvedValue(writeKey);
    expect((await rpcResult(await mcp(initialize()))).instructions).toBe(WRITE_INSTRUCTIONS);
    const tools = (await rpcResult(await mcp(rpc(2, "tools/list")))).tools;
    expect(tools.map((tool: { name: string }) => tool.name)).toEqual([
      ...READ_TOOLS,
      ...WRITE_TOOLS,
    ]);
  });
});

describe("write scope enforcement", () => {
  it.each(WRITE_TOOLS)(
    "rejects %s for a read-only key before touching the database",
    async (name) => {
      await expect(callTool(readContext, name, {})).rejects.toMatchObject({
        status: 403,
        message: "Missing scope: campaigns:write",
      });

      const result = await rpcResult(await mcp(callRpc(3, name, {})));
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toBe("Missing scope: campaigns:write");
      expect(mockPrisma.automation.create).not.toHaveBeenCalled();
      expect(mockPrisma.automation.update).not.toHaveBeenCalled();
      expect(mockPrisma.automation.findFirst).not.toHaveBeenCalled();
    }
  );
});

describe("create_campaign over JSON-RPC", () => {
  it.each([
    ["es", undefined, "Obtener el link", "¡Gracias por comentar! Tocá el botón de abajo y te paso el link.", "Abrir link"],
    ["en", "en", "Send me the link", "Thanks for commenting! Tap the button below and I'll send you the link.", "Open link"],
  ])(
    "creates an active click_to_reveal campaign with %s defaults",
    async (_locale, defaultLocale, buttonLabel, message, linkLabel) => {
      mockPrisma.serviceKey.findUnique.mockResolvedValue(writeKey);
      const args = createArgs(defaultLocale ? { defaultLocale } : {});
      const result = await rpcResult(await mcp(callRpc(4, "create_campaign", args)));

      const data = mockPrisma.automation.create.mock.calls[0][0].data;
      expect(data.isActive).toBe(true);
      expect(data.openingDmEnabled).toBe(true);
      expect(data.openingDmButtonLabel).toBe(buttonLabel);
      expect(data.openingDmMessage).toBe(message);
      expect(data.linkButtonLabel).toBe(linkLabel);

      const { campaign, warnings } = JSON.parse(result.content[0].text);
      expect(warnings).toEqual([]);
      expect(campaign).toMatchObject({
        id: "campaign_1",
        postScope: "specific",
        deliveryMode: "click_to_reveal",
        openingDmReadFallback: true,
        isActive: true,
        links: [{ position: 0, url: "https://lucasmontegu.com/guide", label: linkLabel }],
      });
    }
  );

  it.each([
    ["without deliveryMode", { deliveryMode: undefined }],
    ["without postScope", { postScope: undefined }],
    ["with a specific post but no postId", { postId: undefined }],
    ["with a 21-character opening button label", { openingDmButtonLabel: "x".repeat(21) }],
    ["with an unknown property", { unexpected: true }],
  ])("rejects create_campaign %s without creating anything", async (_label, patch: Record<string, unknown>) => {
    mockPrisma.serviceKey.findUnique.mockResolvedValue(writeKey);
    const args = Object.fromEntries(
      Object.entries({ ...createArgs(), ...patch }).filter(([, value]) => value !== undefined)
    );

    const result = await rpcResult(await mcp(callRpc(5, "create_campaign", args)));
    expect(result.isError).toBe(true);
    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });

  it("creates a paused direct campaign with one unlabeled link", async () => {
    mockPrisma.serviceKey.findUnique.mockResolvedValue(writeKey);
    const result = await rpcResult(
      await mcp(
        callRpc(
          10,
          "create_campaign",
          createArgs({ deliveryMode: "direct", isActive: false })
        )
      )
    );

    const data = mockPrisma.automation.create.mock.calls[0][0].data;
    expect(data.isActive).toBe(false);
    expect(data.openingDmEnabled).toBe(false);
    expect(data.openingDmMessage).toBeNull();
    expect(data.openingDmButtonLabel).toBeNull();
    expect(data.linkButtonLabel).toBe("Abrir link");

    const { campaign } = JSON.parse(result.content[0].text);
    expect(campaign).toMatchObject({
      deliveryMode: "direct",
      isActive: false,
      links: [
        {
          position: 0,
          url: "https://lucasmontegu.com/guide",
          label: "Abrir link",
        },
      ],
    });
  });

  it("rejects click_to_reveal without links without creating anything", async () => {
    mockPrisma.serviceKey.findUnique.mockResolvedValue(writeKey);
    const result = await rpcResult(
      await mcp(callRpc(6, "create_campaign", createArgs({ links: [] })))
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("at least one tracked link");
    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });
});

describe("update_campaign and set_campaign_status over JSON-RPC", () => {
  it("updates only the sent fields and reads the campaign back", async () => {
    mockPrisma.serviceKey.findUnique.mockResolvedValue(writeKey);
    mockPrisma.automation.findFirst
      .mockResolvedValueOnce(campaignRow())
      .mockResolvedValueOnce(campaignRow())
      .mockResolvedValueOnce(campaignRow({ name: "Renamed" }));

    const result = await rpcResult(
      await mcp(callRpc(7, "update_campaign", { id: "campaign_1", name: "Renamed" }))
    );

    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: "campaign_1" },
      data: { name: "Renamed" },
    });
    const { campaign, warnings } = JSON.parse(result.content[0].text);
    expect(warnings).toEqual([]);
    expect(campaign.name).toBe("Renamed");
  });

  it.each([
    ["activates a paused campaign", false, true],
    ["reports no change for the current state", true, false],
  ])("%s", async (_label, existingActive, changed) => {
    mockPrisma.serviceKey.findUnique.mockResolvedValue(writeKey);
    mockPrisma.automation.findFirst.mockResolvedValue({
      id: "campaign_1",
      isActive: existingActive,
    });

    const result = await rpcResult(
      await mcp(callRpc(8, "set_campaign_status", { id: "campaign_1", isActive: true }))
    );
    expect(JSON.parse(result.content[0].text)).toEqual({
      id: "campaign_1",
      isActive: true,
      changed,
    });
    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: "campaign_1" },
      data: { isActive: true },
    });
  });

  it("does not touch a campaign from another workspace", async () => {
    mockPrisma.serviceKey.findUnique.mockResolvedValue(writeKey);
    mockPrisma.automation.findFirst.mockResolvedValue(null);

    const result = await rpcResult(
      await mcp(callRpc(9, "set_campaign_status", { id: "foreign", isActive: false }))
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("Campaign not found");
    expect(mockPrisma.automation.update).not.toHaveBeenCalled();
  });
});
