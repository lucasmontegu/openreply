import { describe, expect, it } from "vitest";
import {
  campaignLinkInputSchema,
  createCampaignSchema,
  updateCampaignSchema,
  validatePatchedCampaignInvariants,
} from "@/lib/campaigns/schema";

const HTTPS_URL = "https://example.com/guide";
const HTTP_URL = "http://example.com/guide";

function createInput(overrides: Record<string, unknown> = {}) {
  return {
    name: "Lead magnet",
    postId: "post_123",
    keywords: ["guide"],
    dmMessage: "Here is the link",
    ...overrides,
  };
}

describe("campaignLinkInputSchema", () => {
  it("accepts an https URL with an optional label", () => {
    expect(
      campaignLinkInputSchema.safeParse({ url: HTTPS_URL, label: "Get the guide" })
        .success
    ).toBe(true);
    expect(campaignLinkInputSchema.safeParse({ url: HTTPS_URL }).success).toBe(
      true
    );
  });

  it("accepts an http URL", () => {
    expect(campaignLinkInputSchema.safeParse({ url: HTTP_URL }).success).toBe(
      true
    );
  });

  it.each([
    ["javascript:alert(1)", "a javascript: URL"],
    ["ftp://x.test/file", "an ftp: URL"],
    ["not a url", "a non-URL string"],
  ])("rejects %s (%s)", (url) => {
    expect(campaignLinkInputSchema.safeParse({ url }).success).toBe(false);
  });

  it("rejects labels longer than 20 characters", () => {
    expect(
      campaignLinkInputSchema.safeParse({
        url: HTTPS_URL,
        label: "a".repeat(21),
      }).success
    ).toBe(false);
  });

  it("rejects unknown link fields", () => {
    expect(
      campaignLinkInputSchema.safeParse({ url: HTTPS_URL, tracked: true }).success
    ).toBe(false);
  });
});

describe("createCampaignSchema", () => {
  it("accepts the fields the UI builder sends", () => {
    const parsed = createCampaignSchema.safeParse(
      createInput({
        matchAnyWord: false,
        openingDmEnabled: true,
        openingDmMessage: "Tap the button",
        openingDmButtonLabel: "Send me the link",
        linkButtonLabel: "Get the guide",
        trackedDestinationUrl: HTTPS_URL,
        secondaryDestinationUrl: HTTP_URL,
        secondaryButtonLabel: "Read more",
        isActive: true,
      })
    );

    expect(parsed.success).toBe(true);
  });

  it("defaults openingDmReadFallback to true", () => {
    const parsed = createCampaignSchema.parse(createInput());

    expect(parsed.openingDmReadFallback).toBe(true);
  });

  it("keeps the UI limit of 64 characters on the opening DM button label", () => {
    const parsed = createCampaignSchema.safeParse(
      createInput({
        openingDmEnabled: true,
        openingDmMessage: "Tap the button",
        openingDmButtonLabel: "a".repeat(64),
      })
    );

    expect(parsed.success).toBe(true);
  });

  it("rejects an opening DM button label longer than 64 characters", () => {
    const parsed = createCampaignSchema.safeParse(
      createInput({
        openingDmEnabled: true,
        openingDmMessage: "Tap the button",
        openingDmButtonLabel: "a".repeat(65),
      })
    );

    expect(parsed.success).toBe(false);
  });

  it("accepts up to three links", () => {
    const parsed = createCampaignSchema.safeParse(
      createInput({
        links: [
          { url: HTTPS_URL },
          { url: HTTP_URL, label: "Read more" },
          { url: "https://example.com/third", label: "Third" },
        ],
      })
    );

    expect(parsed.success).toBe(true);
  });

  it("rejects four links", () => {
    const parsed = createCampaignSchema.safeParse(
      createInput({
        links: [
          { url: HTTPS_URL },
          { url: HTTPS_URL },
          { url: HTTPS_URL },
          { url: HTTPS_URL },
        ],
      })
    );

    expect(parsed.success).toBe(false);
  });

  it.each([
    "trackedDestinationUrl",
    "secondaryDestinationUrl",
    "secondaryButtonLabel",
    "linkButtonLabel",
  ])("rejects links combined with %s", (field) => {
    const legacyValue =
      field === "trackedDestinationUrl" || field === "secondaryDestinationUrl"
        ? HTTPS_URL
        : "Read more";

    const parsed = createCampaignSchema.safeParse(
      createInput({
        links: [{ url: HTTPS_URL, label: "Get the guide" }],
        [field]: legacyValue,
      })
    );

    expect(parsed.success).toBe(false);
  });

  it("still requires a post, keywords and an opening DM message and label", () => {
    expect(
      createCampaignSchema.safeParse(
        createInput({ postId: null, matchAnyPost: false, pendingNextReel: false })
      ).success
    ).toBe(false);
    expect(
      createCampaignSchema.safeParse(createInput({ keywords: [], matchAnyWord: false }))
        .success
    ).toBe(false);
    expect(
      createCampaignSchema.safeParse(
        createInput({ openingDmEnabled: true, openingDmMessage: "" })
      ).success
    ).toBe(false);
  });
});

describe("updateCampaignSchema", () => {
  it("accepts a single-field patch", () => {
    expect(updateCampaignSchema.safeParse({ isActive: false }).success).toBe(
      true
    );
    expect(
      updateCampaignSchema.safeParse({ openingDmReadFallback: false }).success
    ).toBe(true);
  });

  it("accepts links and an empty list to delete them", () => {
    expect(
      updateCampaignSchema.safeParse({ links: [{ url: HTTPS_URL }] }).success
    ).toBe(true);
    expect(updateCampaignSchema.safeParse({ links: [] }).success).toBe(true);
  });

  it("rejects four links", () => {
    expect(
      updateCampaignSchema.safeParse({
        links: [
          { url: HTTPS_URL },
          { url: HTTPS_URL },
          { url: HTTPS_URL },
          { url: HTTPS_URL },
        ],
      }).success
    ).toBe(false);
  });

  it.each([
    "trackedDestinationUrl",
    "secondaryDestinationUrl",
    "secondaryButtonLabel",
    "linkButtonLabel",
  ])("rejects links combined with %s", (field) => {
    const legacyValue =
      field === "trackedDestinationUrl" || field === "secondaryDestinationUrl"
        ? HTTPS_URL
        : "Read more";

    expect(
      updateCampaignSchema.safeParse({
        links: [{ url: HTTPS_URL }],
        [field]: legacyValue,
      }).success
    ).toBe(false);
  });
});

describe("validatePatchedCampaignInvariants", () => {
  // An old campaign saved before the builder enforced these rules.
  const legacyCampaign = {
    postId: null,
    matchAnyPost: false,
    pendingNextReel: false,
    keywords: [],
    matchAnyWord: false,
    openingDmEnabled: true,
    openingDmMessage: null,
    openingDmButtonLabel: null,
  };

  it("ignores groups the patch does not touch", () => {
    expect(
      validatePatchedCampaignInvariants(legacyCampaign, { isActive: false })
    ).toBeNull();
  });

  it("accepts a patch that keeps a touched group valid", () => {
    expect(
      validatePatchedCampaignInvariants(legacyCampaign, { matchAnyPost: true })
    ).toBeNull();
    expect(
      validatePatchedCampaignInvariants(legacyCampaign, {
        openingDmEnabled: false,
      })
    ).toBeNull();
  });

  it("rejects a patch that empties the keywords of a keyword campaign", () => {
    const error = validatePatchedCampaignInvariants(legacyCampaign, {
      matchAnyWord: false,
      keywords: [],
    });

    expect(error?.fieldErrors.keywords).toBeDefined();
    expect(error?.formErrors).toEqual([]);
  });

  it("rejects a patch that leaves the campaign without a post", () => {
    const error = validatePatchedCampaignInvariants(
      { ...legacyCampaign, postId: "post_123" },
      { matchAnyPost: false, pendingNextReel: false, postId: null }
    );

    expect(error?.fieldErrors.postId).toBeDefined();
  });

  it("rejects a patch that enables an opening DM without its texts", () => {
    const error = validatePatchedCampaignInvariants(legacyCampaign, {
      openingDmEnabled: true,
      openingDmMessage: "",
    });

    expect(error?.fieldErrors.openingDmMessage).toBeDefined();
  });

  it("reports every touched group that is invalid", () => {
    const error = validatePatchedCampaignInvariants(legacyCampaign, {
      matchAnyWord: false,
      keywords: [],
      matchAnyPost: false,
      pendingNextReel: false,
      postId: null,
    });

    expect(Object.keys(error?.fieldErrors ?? {}).sort()).toEqual([
      "keywords",
      "postId",
    ]);
  });
});
