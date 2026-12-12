import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  accounts: { findMany: vi.fn(), findFirst: vi.fn() },
  campaigns: { findMany: vi.fn() },
  createContext: vi.fn(),
  getUserMedia: vi.fn(),
}));

vi.mock("@/lib/db/client", () => ({
  prisma: { instagramAccount: state.accounts, automation: state.campaigns },
}));
vi.mock("@/lib/instagram/provider", () => ({
  createInstagramContext: state.createContext,
  getUserMedia: state.getUserMedia,
}));

import { listInstagramAccounts, listInstagramPosts } from "../lib/integrations/instagram";
import { callTool, listTools } from "../lib/integrations/mcp";

const context = { workspaceId: "workspace", keyId: "key", scopes: ["campaigns:read"] };
const account = {
  id: "account",
  workspaceId: "workspace",
  instagramId: "ig",
  username: "user",
  name: "User",
  provider: "META",
  metaLogin: "INSTAGRAM",
  zernioAccountId: null,
  accessToken: "secret-token",
  tokenExpiresAt: null,
  webhookSubscribed: false,
  connectedAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
};

beforeEach(() => {
  vi.clearAllMocks();
  state.accounts.findFirst.mockResolvedValue(account);
  state.createContext.mockResolvedValue({
    provider: "META",
    accessToken: "decrypted-token",
    instagramId: "ig",
    unifiedLogin: false,
  });
  state.campaigns.findMany.mockResolvedValue([]);
});

describe("list_instagram_accounts", () => {
  it("returns only workspace accounts with a credential-free projection", async () => {
    const rows = [
      { id: "account", username: "user", name: "User", provider: "META", connectedAt: new Date("2026-01-01") },
    ];
    state.accounts.findMany.mockResolvedValue(rows);

    expect(await listInstagramAccounts(context)).toEqual(rows);

    const query = state.accounts.findMany.mock.calls[0][0];
    expect(query.where).toEqual({ workspaceId: "workspace" });
    expect(query.orderBy).toEqual({ connectedAt: "desc" });
    expect(query.select).toEqual({
      id: true,
      username: true,
      name: true,
      provider: true,
      connectedAt: true,
    });
    expect(query.select.accessToken).toBeUndefined();
    expect(query.select.zernioAccountId).toBeUndefined();
    expect(JSON.stringify(rows)).not.toContain("secret-token");
  });

  it("returns an empty list for a workspace without accounts", async () => {
    state.accounts.findMany.mockResolvedValue([]);
    expect(await listInstagramAccounts(context)).toEqual([]);
  });
});

describe("list_instagram_posts", () => {
  it("projects posts with assigned and any-post campaigns", async () => {
    const longCaption = "a".repeat(400);
    state.getUserMedia.mockResolvedValue([
      {
        id: "post-1",
        caption: longCaption,
        media_type: "IMAGE",
        media_product_type: undefined,
        timestamp: "2026-01-01T00:00:00Z",
        permalink: "https://instagram.test/p1",
      },
      { id: "post-2", media_type: "VIDEO", timestamp: "2026-01-02T00:00:00Z" },
    ]);
    state.campaigns.findMany.mockResolvedValue([
      { id: "c1", name: "Assigned", isActive: true, postId: "post-1", matchAnyPost: false },
      { id: "c2", name: "Any", isActive: false, postId: null, matchAnyPost: true },
      { id: "c3", name: "Other post", isActive: true, postId: "post-3", matchAnyPost: false },
    ]);

    const result = await listInstagramPosts(context, { instagramAccountId: "account", limit: 25 });

    expect(result.anyPostCampaigns).toEqual([{ id: "c2", name: "Any", isActive: false }]);
    expect(result.posts[0]).toMatchObject({
      id: "post-1",
      permalink: "https://instagram.test/p1",
      caption: longCaption.slice(0, 300),
      mediaType: "IMAGE",
      mediaProductType: null,
      timestamp: "2026-01-01T00:00:00Z",
      assignedCampaigns: [{ id: "c1", name: "Assigned", isActive: true }],
    });
    expect(result.posts[0].caption).toHaveLength(300);
    expect(result.posts[1]).toMatchObject({
      permalink: null,
      caption: null,
      mediaProductType: null,
      assignedCampaigns: [],
    });

    expect(state.accounts.findFirst).toHaveBeenCalledWith({
      where: { id: "account", workspaceId: "workspace" },
    });
    expect(state.getUserMedia).toHaveBeenCalledWith({
      context: expect.anything(),
      limit: 25,
    });
    expect(state.campaigns.findMany.mock.calls[0][0]).toEqual({
      where: {
        workspaceId: "workspace",
        instagramAccountId: "account",
        OR: [{ postId: { in: ["post-1", "post-2"] } }, { matchAnyPost: true }],
      },
      select: { id: true, name: true, isActive: true, postId: true, matchAnyPost: true },
    });
  });

  it("reports the Zernio post limit", async () => {
    state.accounts.findFirst.mockResolvedValue({ ...account, provider: "ZERNIO" });
    state.getUserMedia.mockResolvedValue([]);

    const result = await listInstagramPosts(context, { instagramAccountId: "account", limit: 25 });

    expect(result.limitations).toEqual(["Zernio returns the 25 most recent Instagram posts."]);
  });

  it("returns no limitations for Meta", async () => {
    state.getUserMedia.mockResolvedValue([]);

    const result = await listInstagramPosts(context, { instagramAccountId: "account", limit: 25 });

    expect(result.limitations).toEqual([]);
  });

  it("rejects an account from another workspace without calling the provider", async () => {
    state.accounts.findFirst.mockResolvedValue(null);

    await expect(
      listInstagramPosts(context, { instagramAccountId: "foreign", limit: 25 })
    ).rejects.toMatchObject({ status: 404, message: "Instagram account not found" });
    expect(state.getUserMedia).not.toHaveBeenCalled();
    expect(state.campaigns.findMany).not.toHaveBeenCalled();
  });

  it("hides provider errors, tokens and details", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    state.getUserMedia.mockRejectedValue(new Error("provider secret-token leak"));

    const thrown = await listInstagramPosts(context, {
      instagramAccountId: "account",
      limit: 25,
    }).catch((error: unknown) => error);

    expect(thrown).toMatchObject({ status: 502, message: "Failed to fetch Instagram posts" });
    expect((thrown as Error).message).not.toContain("secret-token");
    expect(logged).toHaveBeenCalledWith("[MCP Instagram Posts] Failed:", "account", "META");
    logged.mockRestore();
  });

  it("rejects limit 51 through the MCP boundary before touching the database", async () => {
    await expect(
      callTool(context, "list_instagram_posts", { instagramAccountId: "account", limit: 51 })
    ).rejects.toMatchObject({ status: 400 });
    expect(state.accounts.findFirst).not.toHaveBeenCalled();
  });
});

describe("Instagram read tools", () => {
  it("advertises explicit annotations for the read-only tools", () => {
    const tools = listTools(context);
    expect(tools.map((tool) => tool.name)).toEqual([
      "list_campaigns",
      "get_campaign",
      "get_campaign_stats",
      "list_instagram_accounts",
      "list_instagram_posts",
    ]);
    expect(tools.find((tool) => tool.name === "list_instagram_accounts")?.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(tools.find((tool) => tool.name === "list_instagram_posts")?.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    });
  });

  it("wires list_instagram_accounts through callTool", async () => {
    state.accounts.findMany.mockResolvedValue([]);
    expect(await callTool(context, "list_instagram_accounts", {})).toEqual([]);
    expect(state.accounts.findMany).toHaveBeenCalledWith({
      where: { workspaceId: "workspace" },
      orderBy: { connectedAt: "desc" },
      select: { id: true, username: true, name: true, provider: true, connectedAt: true },
    });
  });

  it("rejects unknown properties in tool arguments", async () => {
    await expect(
      callTool(context, "list_instagram_posts", {
        instagramAccountId: "account",
        limit: 25,
        extra: true,
      })
    ).rejects.toMatchObject({ status: 400 });
    expect(state.accounts.findFirst).not.toHaveBeenCalled();
  });
});
