import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockSyncCampaignLinks, mockReplaceCampaignLinks } =
  vi.hoisted(() => {
    const mockPrisma = {
      workspace: { findUnique: vi.fn() },
      instagramAccount: { findFirst: vi.fn() },
      automation: {
        create: vi.fn(),
        findFirst: vi.fn(),
        update: vi.fn(),
      },
      $transaction: vi.fn(),
    };
    return {
      mockPrisma,
      mockSyncCampaignLinks: vi.fn(),
      mockReplaceCampaignLinks: vi.fn(),
    };
  });

vi.mock("@/lib/db/client", () => ({
  prisma: mockPrisma,
}));

// The ordered list builder stays real so the tests check the create payload;
// the two transactional writers are spied on to prove which path ran.
vi.mock("@/lib/campaigns/links", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/campaigns/links")>()),
  syncCampaignLinks: mockSyncCampaignLinks,
  replaceCampaignLinks: mockReplaceCampaignLinks,
}));

import { createCampaign, updateCampaign } from "@/lib/campaigns/service";

const WORKSPACE = "workspace_123";
const ACCOUNT = "account_123";
const CAMPAIGN = "automation_123";
const FIRST = "https://example.com/first";
const SECOND = "https://example.com/second";
const THIRD = "https://example.com/third";

function createInput(overrides: Record<string, unknown> = {}) {
  return {
    name: "Lead magnet",
    postId: "post_123",
    keywords: ["guide"],
    dmMessage: "Here is the link",
    instagramAccountId: ACCOUNT,
    ...overrides,
  };
}

// A campaign created before the shared invariants existed: the opening DM is
// enabled without a button label, so only a patch that touches that group can
// fail against it.
function oldCampaign(overrides: Record<string, unknown> = {}) {
  return {
    id: CAMPAIGN,
    workspaceId: WORKSPACE,
    instagramAccountId: ACCOUNT,
    postId: "post_123",
    pendingNextReel: false,
    matchAnyPost: false,
    keywords: ["guide"],
    matchAnyWord: false,
    openingDmEnabled: true,
    openingDmMessage: "Tap the button",
    openingDmButtonLabel: null,
    isActive: true,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.workspace.findUnique.mockResolvedValue({ id: WORKSPACE });
  mockPrisma.instagramAccount.findFirst.mockResolvedValue({ id: ACCOUNT });
  mockPrisma.automation.create.mockImplementation(async ({ data }) => ({
    id: "automation_new",
    ...data,
  }));
  mockPrisma.automation.findFirst.mockResolvedValue(oldCampaign());
  mockPrisma.automation.update.mockImplementation(async ({ data }) => ({
    id: CAMPAIGN,
    ...data,
  }));
  mockPrisma.$transaction.mockImplementation(async (fn) => fn(mockPrisma));
});

describe("createCampaign", () => {
  it("stores an ordered list of 3 links in positions 0, 1 and 2", async () => {
    await createCampaign(
      WORKSPACE,
      createInput({
        links: [
          { url: FIRST, label: "Get the guide" },
          { url: SECOND, label: "Read more" },
          { url: THIRD, label: "Watch the reel" },
        ],
      })
    );

    const data = mockPrisma.automation.create.mock.calls[0][0].data;

    expect(data.trackedLinks.create).toHaveLength(3);
    expect(data.trackedLinks.create.map((link: { position: number }) => link.position)).toEqual([
      0, 1, 2,
    ]);
    expect(
      data.trackedLinks.create.map(
        (link: { destinationUrl: string }) => link.destinationUrl
      )
    ).toEqual([FIRST, SECOND, THIRD]);
    // The first link's title lives on the campaign; later links carry their own.
    expect(data.trackedLinks.create[0].label).toBe("Primary campaign link");
    expect(data.trackedLinks.create[1].label).toBe("Read more");
    expect(data.linkButtonLabel).toBe("Get the guide");
    expect(mockPrisma.automation.create).toHaveBeenCalledWith(
      expect.objectContaining({ include: { trackedLinks: true } })
    );
  });

  it("keeps the legacy UI link fields working", async () => {
    await createCampaign(
      WORKSPACE,
      createInput({
        trackedDestinationUrl: FIRST,
        secondaryDestinationUrl: SECOND,
        secondaryButtonLabel: "Read more",
        linkButtonLabel: "Get the guide",
      })
    );

    const data = mockPrisma.automation.create.mock.calls[0][0].data;

    expect(data.trackedLinks.create).toHaveLength(2);
    expect(
      data.trackedLinks.create.map((link: { position: number }) => link.position)
    ).toEqual([0, 1]);
    expect(data.linkButtonLabel).toBe("Get the guide");
    expect(data.openingDmReadFallback).toBe(true);
  });

  it("rejects a non-http link before anything is written", async () => {
    await expect(
      createCampaign(
        WORKSPACE,
        createInput({ links: [{ url: "javascript:alert(1)" }] })
      )
    ).rejects.toMatchObject({ status: 400, message: "Invalid input" });

    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });

  it("rejects a missing Instagram account", async () => {
    mockPrisma.instagramAccount.findFirst.mockResolvedValue(null);

    await expect(createCampaign(WORKSPACE, createInput())).rejects.toMatchObject(
      {
        status: 400,
        message: "Connect Instagram before creating campaigns",
      }
    );

    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });
});

describe("updateCampaign", () => {
  it("saves an isActive patch on an old campaign with an incomplete opening DM", async () => {
    await updateCampaign(WORKSPACE, CAMPAIGN, { isActive: false });

    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: CAMPAIGN },
      data: { isActive: false },
    });
    expect(mockSyncCampaignLinks).toHaveBeenCalledWith(
      mockPrisma,
      expect.objectContaining({ workspaceId: WORKSPACE, automationId: CAMPAIGN })
    );
  });

  it("rejects a patch that leaves neither keywords nor any-word matching", async () => {
    await expect(
      updateCampaign(WORKSPACE, CAMPAIGN, {
        matchAnyWord: false,
        keywords: [],
      })
    ).rejects.toMatchObject({
      status: 400,
      message: "Invalid input",
      details: { fieldErrors: { keywords: expect.any(Array) } },
    });

    expect(mockPrisma.automation.update).not.toHaveBeenCalled();
  });

  it("rejects links mixed with the legacy link fields", async () => {
    await expect(
      updateCampaign(WORKSPACE, CAMPAIGN, {
        links: [{ url: FIRST }],
        trackedDestinationUrl: FIRST,
      })
    ).rejects.toMatchObject({ status: 400, message: "Invalid input" });

    expect(mockPrisma.automation.update).not.toHaveBeenCalled();
  });

  it("clears the link button label and replaces links with an empty list", async () => {
    await updateCampaign(WORKSPACE, CAMPAIGN, { links: [] });

    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: CAMPAIGN },
      data: { linkButtonLabel: null },
    });
    expect(mockReplaceCampaignLinks).toHaveBeenCalledWith(mockPrisma, {
      workspaceId: WORKSPACE,
      automationId: CAMPAIGN,
      links: [],
    });
    expect(mockSyncCampaignLinks).not.toHaveBeenCalled();
  });

  it("replaces links in the same transaction after the campaign update", async () => {
    await updateCampaign(WORKSPACE, CAMPAIGN, {
      links: [{ url: FIRST, label: "Open link" }],
    });

    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: CAMPAIGN },
      data: { linkButtonLabel: "Open link" },
    });
    expect(mockReplaceCampaignLinks).toHaveBeenCalledWith(mockPrisma, {
      workspaceId: WORKSPACE,
      automationId: CAMPAIGN,
      links: [{ url: FIRST, label: "Open link" }],
    });
    expect(
      mockPrisma.automation.update.mock.invocationCallOrder[0]
    ).toBeLessThan(mockReplaceCampaignLinks.mock.invocationCallOrder[0]);
  });

  it("clears the opening DM texts when the opening DM is disabled", async () => {
    await updateCampaign(WORKSPACE, CAMPAIGN, { openingDmEnabled: false });

    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: CAMPAIGN },
      data: {
        openingDmEnabled: false,
        openingDmMessage: null,
        openingDmButtonLabel: null,
      },
    });
  });

  it("persists openingDmReadFallback", async () => {
    await updateCampaign(WORKSPACE, CAMPAIGN, { openingDmReadFallback: false });

    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: CAMPAIGN },
      data: { openingDmReadFallback: false },
    });
  });

  it("rejects an account from another workspace", async () => {
    mockPrisma.instagramAccount.findFirst.mockResolvedValue(null);

    await expect(
      updateCampaign(WORKSPACE, CAMPAIGN, {
        instagramAccountId: "account_foreign",
      })
    ).rejects.toMatchObject({
      status: 404,
      message: "Instagram account not found",
    });

    expect(mockPrisma.automation.update).not.toHaveBeenCalled();
  });

  it("rejects a campaign outside the workspace", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(null);

    await expect(
      updateCampaign(WORKSPACE, CAMPAIGN, { isActive: false })
    ).rejects.toMatchObject({ status: 404, message: "Campaign not found" });

    expect(mockPrisma.automation.update).not.toHaveBeenCalled();
  });
});
