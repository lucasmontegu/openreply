import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ campaigns: { findFirst: vi.fn() } }));
vi.mock("@/lib/db/client", () => ({ prisma: { automation: state.campaigns } }));
vi.mock("@/lib/integrations/auth", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/integrations/auth")>();
  return {
    ...actual,
    authenticateService: vi.fn(async () => ({ workspaceId: "workspace", keyId: "key", scopes: ["campaigns:read"] })),
  };
});

import { getCampaign } from "../lib/integrations/campaigns";
import { GET as rest } from "../app/api/v1/campaigns/route";

const context = { workspaceId: "workspace", keyId: "key", scopes: ["campaigns:read"] };

const campaign = (overrides: Record<string, unknown> = {}) => ({
  id: "campaign",
  name: "Campaign",
  matchAnyPost: false,
  pendingNextReel: false,
  openingDmEnabled: false,
  openingDmMessage: null,
  openingDmButtonLabel: null,
  openingDmReadFallback: true,
  linkButtonLabel: null,
  trackedLinks: [],
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getCampaign derived fields", () => {
  it.each([
    [{ matchAnyPost: true, pendingNextReel: false }, "any"],
    [{ matchAnyPost: false, pendingNextReel: true }, "next_reel"],
    [{ matchAnyPost: false, pendingNextReel: false }, "specific"],
  ])("derives postScope %#", async (flags, expected) => {
    state.campaigns.findFirst.mockResolvedValue(campaign(flags));
    expect((await getCampaign(context, "campaign")).postScope).toBe(expected);
  });

  it("reports click_to_reveal only when the opening DM is complete", async () => {
    state.campaigns.findFirst.mockResolvedValue(campaign({
      openingDmEnabled: true,
      openingDmMessage: "Thanks!",
      openingDmButtonLabel: "Get the link",
    }));
    expect((await getCampaign(context, "campaign")).deliveryMode).toBe("click_to_reveal");

    for (const partial of [
      { openingDmMessage: null },
      { openingDmButtonLabel: null },
      { openingDmMessage: "" },
    ]) {
      state.campaigns.findFirst.mockResolvedValue(campaign({
        openingDmEnabled: true,
        openingDmMessage: "Thanks!",
        openingDmButtonLabel: "Get the link",
        ...partial,
      }));
      expect((await getCampaign(context, "campaign")).deliveryMode).toBe("direct");
    }

    state.campaigns.findFirst.mockResolvedValue(campaign({ openingDmEnabled: false }));
    expect((await getCampaign(context, "campaign")).deliveryMode).toBe("direct");
  });

  it("exposes the opening DM read fallback flag", async () => {
    state.campaigns.findFirst.mockResolvedValue(campaign({ openingDmReadFallback: true }));
    expect((await getCampaign(context, "campaign")).openingDmReadFallback).toBe(true);
    state.campaigns.findFirst.mockResolvedValue(campaign({ openingDmReadFallback: false }));
    expect((await getCampaign(context, "campaign")).openingDmReadFallback).toBe(false);
    expect(state.campaigns.findFirst.mock.calls[0][0].select.openingDmReadFallback).toBe(true);
  });

  it("keeps existing fields and never selects the share slug or account", async () => {
    state.campaigns.findFirst.mockResolvedValue(campaign({
      trackedLinks: [{ destinationUrl: "https://example.test/one", label: "One", position: 0 }],
    }));
    const result = await getCampaign(context, "campaign");
    expect(result.trackedDestinationUrl).toBe("https://example.test/one");
    expect(result.secondaryDestinationUrl).toBeNull();
    expect(result.trackedLinks).toHaveLength(1);
    const selection = state.campaigns.findFirst.mock.calls[0][0];
    expect(selection.where).toEqual({ id: "campaign", workspaceId: "workspace" });
    expect(selection.select.reportShareSlug).toBeUndefined();
    expect(selection.select.instagramAccount).toBeUndefined();
  });
});

describe("getCampaign links", () => {
  it("returns an empty list when the campaign has no tracked links", async () => {
    state.campaigns.findFirst.mockResolvedValue(campaign());
    expect((await getCampaign(context, "campaign")).links).toEqual([]);
  });

  it("numbers one link from zero and uses the campaign button label", async () => {
    state.campaigns.findFirst.mockResolvedValue(campaign({
      linkButtonLabel: "Send me the link",
      trackedLinks: [{ destinationUrl: "https://example.test/one", label: "Primary campaign link", position: 0 }],
    }));
    expect((await getCampaign(context, "campaign")).links).toEqual([
      { position: 0, url: "https://example.test/one", label: "Send me the link" },
    ]);
  });

  it("numbers three links, using each own label after the first", async () => {
    state.campaigns.findFirst.mockResolvedValue(campaign({
      linkButtonLabel: "First",
      trackedLinks: [
        { destinationUrl: "https://example.test/1", label: "Primary campaign link", position: 0 },
        { destinationUrl: "https://example.test/2", label: "Second", position: 1 },
        { destinationUrl: "https://example.test/3", label: "Third", position: 2 },
      ],
    }));
    expect((await getCampaign(context, "campaign")).links).toEqual([
      { position: 0, url: "https://example.test/1", label: "First" },
      { position: 1, url: "https://example.test/2", label: "Second" },
      { position: 2, url: "https://example.test/3", label: "Third" },
    ]);
  });

  it("caps four tracked links at three positions", async () => {
    state.campaigns.findFirst.mockResolvedValue(campaign({
      linkButtonLabel: "First",
      trackedLinks: [
        { destinationUrl: "https://example.test/1", label: "Primary campaign link", position: 0 },
        { destinationUrl: "https://example.test/2", label: "Second", position: 1 },
        { destinationUrl: "https://example.test/3", label: "Third", position: 2 },
        { destinationUrl: "https://example.test/4", label: "Fourth", position: 3 },
      ],
    }));
    const links = (await getCampaign(context, "campaign")).links;
    expect(links).toHaveLength(3);
    expect(links.map(link => link.position)).toEqual([0, 1, 2]);
    expect(links.some(link => link.url === "https://example.test/4")).toBe(false);
  });

  it("inherits the first tracked label on a campaign without a button label", async () => {
    state.campaigns.findFirst.mockResolvedValue(campaign({
      linkButtonLabel: null,
      trackedLinks: [{ destinationUrl: "https://example.test/one", label: "Read the full guide today", position: 0 }],
    }));
    const label = (await getCampaign(context, "campaign")).links[0].label;
    expect(label).toBe("Read the full guide today".slice(0, 20));
  });

  it("falls back to Open link truncated to twenty characters", async () => {
    state.campaigns.findFirst.mockResolvedValue(campaign({
      trackedLinks: [
        { destinationUrl: "https://example.test/one", label: null, position: 0 },
        { destinationUrl: "https://example.test/two", label: null, position: 1 },
      ],
    }));
    expect((await getCampaign(context, "campaign")).links).toEqual([
      { position: 0, url: "https://example.test/one", label: "Open link" },
      { position: 1, url: "https://example.test/two", label: "Open link" },
    ]);
  });
});

describe("REST parity", () => {
  it("returns the same JSON body as getCampaign", async () => {
    state.campaigns.findFirst.mockImplementation(async () => campaign({
      matchAnyPost: true,
      openingDmEnabled: true,
      openingDmMessage: "Thanks!",
      openingDmButtonLabel: "Get the link",
      openingDmReadFallback: false,
      linkButtonLabel: "First",
      trackedLinks: [
        { destinationUrl: "https://example.test/1", label: "Primary campaign link", position: 0 },
        { destinationUrl: "https://example.test/2", label: "Second", position: 1 },
      ],
    }));
    const response = await rest(new Request("https://example.test/api/v1/campaigns?id=campaign"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body.data).toEqual(await getCampaign(context, "campaign"));
    expect(body.data).toMatchObject({
      postScope: "any",
      deliveryMode: "click_to_reveal",
      openingDmReadFallback: false,
      links: [
        { position: 0, url: "https://example.test/1", label: "First" },
        { position: 1, url: "https://example.test/2", label: "Second" },
      ],
    });
  });
});
