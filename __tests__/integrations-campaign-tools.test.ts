import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => {
  const mockPrisma = {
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
  return { mockPrisma };
});

vi.mock("@/lib/db/client", () => ({ prisma: mockPrisma }));

import {
  createCampaignTool,
  setCampaignStatusTool,
  updateCampaignTool,
  MCP_LOCALE_DEFAULTS,
} from "../lib/integrations/campaign-tools";

const WORKSPACE = "workspace_1";
const ACCOUNT = "account_1";
const CAMPAIGN = "campaign_1";
const LINK = "https://lucasmontegu.com/guide";
const SECOND = "https://lucasmontegu.com/reel";
const THIRD = "https://lucasmontegu.com/call";

const context = {
  workspaceId: WORKSPACE,
  keyId: "key_1",
  scopes: ["campaigns:read", "campaigns:write"],
};

/** A stored campaign row shaped like the `getCampaign` projection. */
function campaignRow(overrides: Record<string, unknown> = {}) {
  return {
    id: CAMPAIGN,
    name: "Launch",
    goal: null,
    instagramAccountId: ACCOUNT,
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
    instagramAccountId: ACCOUNT,
    name: "Launch",
    postScope: "specific",
    postId: "post_1",
    keywords: ["guide"],
    dmMessage: "Here is the link",
    deliveryMode: "direct",
    ...overrides,
  };
}

type CreatedCampaignData = Record<string, unknown> & {
  isActive: boolean;
  openingDmEnabled: boolean;
  openingDmMessage: string | null;
  openingDmButtonLabel: string | null;
  linkButtonLabel: string | null;
  dmMessage: string;
  trackedLinks: {
    create: { destinationUrl: string; label: string; position: number }[];
  };
};

function createdData() {
  return mockPrisma.automation.create.mock.calls[0][0]
    .data as CreatedCampaignData;
}

/** Evaluate the scalar and `{ not }` filters the tools send to `findMany`. */
function filterCampaigns(
  rows: Record<string, unknown>[],
  where: Record<string, unknown>
) {
  return rows.filter((row) =>
    Object.entries(where).every(([field, value]) => {
      if (value && typeof value === "object" && "not" in value) {
        return row[field] !== (value as { not: unknown }).not;
      }
      return row[field] === value;
    })
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.workspace.findUnique.mockResolvedValue({ id: WORKSPACE });
  mockPrisma.instagramAccount.findFirst.mockResolvedValue({ id: ACCOUNT });
  mockPrisma.automation.findMany.mockResolvedValue([]);
  mockPrisma.automation.update.mockImplementation(async ({ data }) => ({
    id: CAMPAIGN,
    ...data,
  }));
  mockPrisma.$transaction.mockImplementation(
    async (callback: (tx: unknown) => unknown) => callback(mockPrisma)
  );
  mockPrisma.trackedLink.findMany.mockResolvedValue([]);
});

describe("create_campaign", () => {
  beforeEach(() => {
    mockPrisma.automation.create.mockImplementation(async ({ data }) => ({
      id: CAMPAIGN,
      ...data,
    }));
    mockPrisma.automation.findFirst.mockImplementation(async () =>
      rowFromCreate(createdData())
    );
  });

  it("creates an active direct campaign and defaults the single link label to Spanish", async () => {
    const result = await createCampaignTool(
      context,
      createArgs({ links: [{ url: LINK }] })
    );

    const data = createdData();
    expect(data.isActive).toBe(true);
    expect(data.openingDmEnabled).toBe(false);
    expect(data.linkButtonLabel).toBe("Abrir link");
    expect(data.trackedLinks.create).toHaveLength(1);
    expect(result.campaign.deliveryMode).toBe("direct");
    expect(result.campaign.links).toEqual([
      { position: 0, url: LINK, label: "Abrir link" },
    ]);
  });

  it("defaults the single link label to English when asked", async () => {
    const result = await createCampaignTool(
      context,
      createArgs({ links: [{ url: LINK }], defaultLocale: "en" })
    );

    expect(createdData().linkButtonLabel).toBe("Open link");
    expect(result.campaign.links[0].label).toBe("Open link");
  });

  it("keeps an explicit link label over the locale default", async () => {
    const result = await createCampaignTool(
      context,
      createArgs({ links: [{ url: LINK, label: "Get the guide" }] })
    );

    expect(createdData().linkButtonLabel).toBe("Get the guide");
    expect(result.campaign.links[0].label).toBe("Get the guide");
  });

  it.each([
    ["es", MCP_LOCALE_DEFAULTS.es],
    ["en", MCP_LOCALE_DEFAULTS.en],
  ])("stores the %s click_to_reveal defaults", async (locale, expected) => {
    const result = await createCampaignTool(
      context,
      createArgs({
        deliveryMode: "click_to_reveal",
        defaultLocale: locale,
        links: [{ url: LINK }],
      })
    );

    const data = createdData();
    expect(data.openingDmEnabled).toBe(true);
    expect(data.openingDmMessage).toBe(expected.openingDmMessage);
    expect(data.openingDmButtonLabel).toBe(expected.openingDmButtonLabel);
    expect(result.campaign.deliveryMode).toBe("click_to_reveal");
  });

  it("keeps explicit opening DM texts over the locale defaults", async () => {
    await createCampaignTool(
      context,
      createArgs({
        deliveryMode: "click_to_reveal",
        openingDmMessage: "Custom message",
        openingDmButtonLabel: "Custom label",
        links: [{ url: LINK }],
      })
    );

    const data = createdData();
    expect(data.openingDmMessage).toBe("Custom message");
    expect(data.openingDmButtonLabel).toBe("Custom label");
  });

  it.each([
    ["missing deliveryMode", { deliveryMode: undefined }, "Invalid tool arguments"],
    ["missing postScope", { postScope: undefined }, "Invalid tool arguments"],
    ["unsupported locale", { defaultLocale: "fr" }, "Invalid tool arguments"],
    [
      "specific post without postId",
      { postId: undefined },
      'postScope "specific" needs a postId',
    ],
  ])("rejects %s before writing", async (_name, overrides, message) => {
    await expect(
      createCampaignTool(context, createArgs(overrides))
    ).rejects.toThrow(message);
    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });

  it("rejects an unknown argument", async () => {
    await expect(
      createCampaignTool(context, { ...createArgs(), extra: true })
    ).rejects.toThrow("Invalid tool arguments");
    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });

  it("rejects a 21-character opening DM button label", async () => {
    await expect(
      createCampaignTool(
        context,
        createArgs({
          deliveryMode: "click_to_reveal",
          openingDmButtonLabel: "a".repeat(21),
          links: [{ url: LINK }],
        })
      )
    ).rejects.toThrow("Invalid tool arguments");
    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });
});

describe("create_campaign links", () => {
  beforeEach(() => {
    mockPrisma.automation.create.mockImplementation(async ({ data }) => ({
      id: CAMPAIGN,
      ...data,
    }));
    mockPrisma.automation.findFirst.mockImplementation(async () =>
      rowFromCreate(createdData())
    );
  });

  it("stores 3 links in button order with their labels", async () => {
    await createCampaignTool(
      context,
      createArgs({
        links: [
          { url: LINK, label: "Get the guide" },
          { url: SECOND, label: "Watch the reel" },
          { url: THIRD, label: "Book a call" },
        ],
      })
    );

    const creates = createdData().trackedLinks.create;
    expect(creates.map((link: { position: number }) => link.position)).toEqual([
      0, 1, 2,
    ]);
    expect(
      creates.map((link: { destinationUrl: string }) => link.destinationUrl)
    ).toEqual([LINK, SECOND, THIRD]);
    // The first button title lives on the campaign, as in the builder.
    expect(creates[0].label).toBe("Primary campaign link");
    expect(creates[1].label).toBe("Watch the reel");
    expect(createdData().linkButtonLabel).toBe("Get the guide");
  });

  it("rejects 4 links with the Meta limit suggestion", async () => {
    await expect(
      createCampaignTool(
        context,
        createArgs({
          links: [1, 2, 3, 4].map((index) => ({
            url: `https://example.test/${index}`,
            label: `Button ${index}`,
          })),
        })
      )
    ).rejects.toThrow(
      "Meta allows at most 3 buttons. Put extra links in dmMessage as plain text (untracked) or link one resources page"
    );
    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });

  it("rejects 2 links when one has no label", async () => {
    await expect(
      createCampaignTool(
        context,
        createArgs({ links: [{ url: LINK, label: "First" }, { url: SECOND }] })
      )
    ).rejects.toThrow("Every button needs a label");
    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });

  it.each([
    ["javascript:", "javascript:alert(1)"],
    ["ftp:", "ftp://example.test/file"],
  ])("rejects a %s link", async (_name, url) => {
    await expect(
      createCampaignTool(context, createArgs({ links: [{ url }] }))
    ).rejects.toThrow("Invalid tool arguments");
    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });

  it("rejects click_to_reveal with an empty link list", async () => {
    await expect(
      createCampaignTool(
        context,
        createArgs({ deliveryMode: "click_to_reveal", links: [] })
      )
    ).rejects.toThrow("click_to_reveal needs at least one tracked link");
    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });
});

describe("create_campaign message limits", () => {
  beforeEach(() => {
    mockPrisma.automation.create.mockImplementation(async ({ data }) => ({
      id: CAMPAIGN,
      ...data,
    }));
    mockPrisma.automation.findFirst.mockImplementation(async () =>
      rowFromCreate(createdData())
    );
  });

  it("rejects a dmMessage over 640 characters when links are sent", async () => {
    await expect(
      createCampaignTool(
        context,
        createArgs({
          dmMessage: "a".repeat(641),
          links: [{ url: LINK }],
        })
      )
    ).rejects.toThrow(
      "dmMessage must be 640 characters or fewer when the campaign sends link buttons"
    );
    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });

  it("allows a 1000-character dmMessage without links", async () => {
    await createCampaignTool(
      context,
      createArgs({ dmMessage: "a".repeat(1000) })
    );
    expect(createdData().dmMessage).toHaveLength(1000);
  });

  it("rejects an openingDmMessage over 640 characters", async () => {
    await expect(
      createCampaignTool(
        context,
        createArgs({
          deliveryMode: "click_to_reveal",
          openingDmMessage: "a".repeat(641),
          links: [{ url: LINK }],
        })
      )
    ).rejects.toThrow("Invalid tool arguments");
    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });
});

describe("create_campaign duplicate post warnings", () => {
  beforeEach(() => {
    mockPrisma.automation.create.mockImplementation(async ({ data }) => ({
      id: CAMPAIGN,
      ...data,
    }));
    mockPrisma.automation.findFirst.mockImplementation(async () =>
      rowFromCreate(createdData())
    );
  });

  it("warns about another campaign on the same post and account", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      { id: "other", name: "Other campaign" },
    ]);

    const result = await createCampaignTool(context, createArgs());

    expect(mockPrisma.automation.findMany).toHaveBeenCalledWith({
      where: {
        workspaceId: WORKSPACE,
        instagramAccountId: ACCOUNT,
        postId: "post_1",
        id: { not: CAMPAIGN },
      },
      select: { id: true, name: true },
    });
    expect(result.warnings).toEqual([
      'Post post_1 is already used by campaign "Other campaign" (other)',
    ]);
  });

  it("does not warn about the campaign it just created", async () => {
    const rows = [
      {
        id: CAMPAIGN,
        workspaceId: WORKSPACE,
        instagramAccountId: ACCOUNT,
        postId: "post_1",
        name: "Launch",
      },
      {
        id: "other",
        workspaceId: WORKSPACE,
        instagramAccountId: ACCOUNT,
        postId: "post_1",
        name: "Other campaign",
      },
    ];
    mockPrisma.automation.findMany.mockImplementation(
      async ({ where }: { where: Record<string, unknown> }) =>
        filterCampaigns(rows, where)
    );

    const result = await createCampaignTool(context, createArgs());

    expect(result.warnings).toEqual([
      'Post post_1 is already used by campaign "Other campaign" (other)',
    ]);
  });

  it("scopes the warning to the campaign's own account", async () => {
    const result = await createCampaignTool(context, createArgs());

    expect(mockPrisma.automation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ instagramAccountId: ACCOUNT }),
      })
    );
    expect(result.warnings).toEqual([]);
  });

  it("does not look for duplicates on an any-post campaign", async () => {
    const result = await createCampaignTool(
      context,
      createArgs({ postScope: "any", postId: undefined })
    );

    expect(mockPrisma.automation.findMany).not.toHaveBeenCalled();
    expect(result.warnings).toEqual([]);
  });
});

describe("update_campaign", () => {
  beforeEach(() => {
    mockPrisma.automation.findFirst.mockResolvedValue(
      campaignRow({ _count: { trackedLinks: 1 } })
    );
  });

  it("changes only the fields that were sent", async () => {
    await updateCampaignTool(context, { id: CAMPAIGN, name: "Renamed" });

    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: CAMPAIGN },
      data: { name: "Renamed" },
    });
  });

  it("updates the link in position 0 in place, keeping its row", async () => {
    mockPrisma.trackedLink.findMany.mockResolvedValue([
      { id: "link_1", position: 0 },
    ]);

    await updateCampaignTool(context, {
      id: CAMPAIGN,
      links: [{ url: LINK, label: "First" }],
    });

    expect(mockPrisma.trackedLink.update).toHaveBeenCalledWith({
      where: { id: "link_1" },
      data: { destinationUrl: LINK, label: "Primary campaign link" },
    });
    expect(mockPrisma.trackedLink.create).not.toHaveBeenCalled();
    expect(mockPrisma.trackedLink.delete).not.toHaveBeenCalled();
    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: CAMPAIGN },
      data: { linkButtonLabel: "First" },
    });
  });

  it("deletes every link and clears the button label with an empty list", async () => {
    mockPrisma.trackedLink.findMany.mockResolvedValue([
      { id: "link_1", position: 0 },
      { id: "link_2", position: 1 },
    ]);

    await updateCampaignTool(context, { id: CAMPAIGN, links: [] });

    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: CAMPAIGN },
      data: { linkButtonLabel: null },
    });
    expect(mockPrisma.trackedLink.delete).toHaveBeenCalledTimes(2);
  });

  it("clears the opening DM texts when moving to direct", async () => {
    await updateCampaignTool(context, {
      id: CAMPAIGN,
      deliveryMode: "direct",
    });

    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: CAMPAIGN },
      data: {
        openingDmEnabled: false,
        openingDmMessage: null,
        openingDmButtonLabel: null,
      },
    });
  });

  it("applies the Spanish opening DM defaults when moving to click_to_reveal", async () => {
    await updateCampaignTool(context, {
      id: CAMPAIGN,
      deliveryMode: "click_to_reveal",
    });

    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: CAMPAIGN },
      data: {
        openingDmEnabled: true,
        openingDmMessage: MCP_LOCALE_DEFAULTS.es.openingDmMessage,
        openingDmButtonLabel: MCP_LOCALE_DEFAULTS.es.openingDmButtonLabel,
      },
    });
  });

  it("applies English defaults but keeps stored opening DM texts", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(
      campaignRow({
        _count: { trackedLinks: 1 },
        openingDmMessage: "Stored message",
        openingDmButtonLabel: "Stored label",
      })
    );

    await updateCampaignTool(context, {
      id: CAMPAIGN,
      deliveryMode: "click_to_reveal",
      defaultLocale: "en",
    });

    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: CAMPAIGN },
      data: {
        openingDmEnabled: true,
        openingDmMessage: "Stored message",
        openingDmButtonLabel: "Stored label",
      },
    });
  });

  it("rejects click_to_reveal on a campaign without links", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(
      campaignRow({ _count: { trackedLinks: 0 } })
    );

    await expect(
      updateCampaignTool(context, { id: CAMPAIGN, deliveryMode: "click_to_reveal" })
    ).rejects.toThrow("click_to_reveal needs at least one tracked link");
    expect(mockPrisma.automation.update).not.toHaveBeenCalled();
  });

  it("rejects removing every link from a stored click_to_reveal campaign", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(
      campaignRow({
        _count: { trackedLinks: 1 },
        openingDmEnabled: true,
        openingDmMessage: "Thanks for commenting!",
        openingDmButtonLabel: "Send me the link",
      })
    );

    await expect(
      updateCampaignTool(context, { id: CAMPAIGN, links: [] })
    ).rejects.toThrow("click_to_reveal needs at least one tracked link");
    expect(mockPrisma.automation.update).not.toHaveBeenCalled();
  });

  it.each([
    [
      "openingDmMessage",
      { openingDmMessage: "a".repeat(700) },
      "opening DM message is 700 characters",
    ],
    [
      "openingDmButtonLabel",
      { openingDmButtonLabel: "a".repeat(30) },
      "opening DM button label is 30 characters",
    ],
  ])(
    "rejects a stored %s over Meta's limit when moving to click_to_reveal",
    async (_name, stored, message) => {
      mockPrisma.automation.findFirst.mockResolvedValue(
        campaignRow({
          _count: { trackedLinks: 1 },
          openingDmEnabled: true,
          openingDmMessage: "Thanks for commenting!",
          openingDmButtonLabel: "Send me the link",
          ...stored,
        })
      );

      await expect(
        updateCampaignTool(context, {
          id: CAMPAIGN,
          deliveryMode: "click_to_reveal",
        })
      ).rejects.toThrow(message);
      expect(mockPrisma.automation.update).not.toHaveBeenCalled();
    }
  );

  it("explains that the stored dmMessage is too long when the patch does not touch it", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(
      campaignRow({
        _count: { trackedLinks: 1 },
        dmMessage: "a".repeat(700),
      })
    );

    await expect(
      updateCampaignTool(context, { id: CAMPAIGN, name: "Renamed" })
    ).rejects.toThrow("The stored dmMessage is 700 characters");
    expect(mockPrisma.automation.update).not.toHaveBeenCalled();
  });

  it("rejects a patch that leaves neither keywords nor any-word matching, with the first issue", async () => {
    await expect(
      updateCampaignTool(context, {
        id: CAMPAIGN,
        matchAnyWord: false,
        keywords: [],
      })
    ).rejects.toMatchObject({
      status: 400,
      message: "Invalid input: Add at least one keyword, or match any word",
    });
    expect(mockPrisma.automation.update).not.toHaveBeenCalled();
  });

  it("maps a concrete postId to the specific post scope", async () => {
    await updateCampaignTool(context, { id: CAMPAIGN, postId: "post_9" });

    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: CAMPAIGN },
      data: { matchAnyPost: false, pendingNextReel: false, postId: "post_9" },
    });
  });

  it("warns about duplicates but excludes the campaign itself", async () => {
    mockPrisma.automation.findMany.mockResolvedValue([
      { id: "other", name: "Other campaign" },
    ]);

    const result = await updateCampaignTool(context, {
      id: CAMPAIGN,
      name: "Renamed",
    });

    expect(mockPrisma.automation.findMany).toHaveBeenCalledWith({
      where: {
        workspaceId: WORKSPACE,
        instagramAccountId: ACCOUNT,
        postId: "post_1",
        id: { not: CAMPAIGN },
      },
      select: { id: true, name: true },
    });
    expect(result.warnings).toEqual([
      'Post post_1 is already used by campaign "Other campaign" (other)',
    ]);
  });

  it("rejects a campaign from another workspace", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(null);

    await expect(
      updateCampaignTool(context, { id: CAMPAIGN, name: "Renamed" })
    ).rejects.toMatchObject({ status: 404, message: "Campaign not found" });
    expect(mockPrisma.automation.update).not.toHaveBeenCalled();
  });
});

describe("set_campaign_status", () => {
  it("reports changed true when the status flips", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue({
      id: CAMPAIGN,
      isActive: true,
    });

    const result = await setCampaignStatusTool(context, {
      id: CAMPAIGN,
      isActive: false,
    });

    expect(result).toEqual({ id: CAMPAIGN, isActive: false, changed: true });
    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: CAMPAIGN },
      data: { isActive: false },
    });
    // A status flip leaves the campaign's links untouched.
    expect(mockPrisma.trackedLink.delete).not.toHaveBeenCalled();
    expect(mockPrisma.trackedLink.update).not.toHaveBeenCalled();
  });

  it("reports changed false when the status already matches", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue({
      id: CAMPAIGN,
      isActive: false,
    });

    const result = await setCampaignStatusTool(context, {
      id: CAMPAIGN,
      isActive: false,
    });

    expect(result).toEqual({ id: CAMPAIGN, isActive: false, changed: false });
  });

  it("rejects a campaign from another workspace without writing", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(null);

    await expect(
      setCampaignStatusTool(context, { id: CAMPAIGN, isActive: true })
    ).rejects.toMatchObject({ status: 404, message: "Campaign not found" });
    expect(mockPrisma.automation.update).not.toHaveBeenCalled();
  });
});

describe("scope", () => {
  it("refuses write tools on a read-only service key", async () => {
    const readOnly = { ...context, scopes: ["campaigns:read"] };

    await expect(
      createCampaignTool(readOnly, createArgs())
    ).rejects.toMatchObject({
      status: 403,
      message: "Missing scope: campaigns:write",
    });
    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });
});
