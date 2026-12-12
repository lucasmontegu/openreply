import { z } from "zod";
import { MAX_CAMPAIGN_LINKS } from "@/lib/campaigns/links";

// A tracked link's URL is restricted to http(s). `z.url({ protocol })` is the
// boundary that rejects `javascript:` and `ftp:` before anything is saved.
export const campaignLinkInputSchema = z
  .object({
    url: z.url({ protocol: /^https?$/ }).max(2048),
    label: z.string().trim().min(1).max(20).optional(),
  })
  .strict();

const legacyLinkFields = [
  "trackedDestinationUrl",
  "secondaryDestinationUrl",
  "secondaryButtonLabel",
  "linkButtonLabel",
] as const;

const LEGACY_LINK_FIELDS_MESSAGE =
  "Send either links or the legacy link fields, not both";

// Shared with `validatePatchedCampaignInvariants`, so a create and an update
// reject a broken campaign with the same message.
const POST_INVARIANT_MESSAGE = "Choose which post(s) trigger the campaign";
const KEYWORDS_INVARIANT_MESSAGE =
  "Add at least one keyword, or match any word";
const OPENING_DM_INVARIANT_MESSAGE =
  "Opening DM needs a message and a button label";

// The ordered `links` list replaces the legacy link fields, so a body that
// carries both is ambiguous and is rejected instead of picking a winner.
function linksDoNotMixWithLegacyFields(data: Record<string, unknown>) {
  return (
    data.links === undefined ||
    legacyLinkFields.every((field) => data[field] === undefined)
  );
}

export const createCampaignSchema = z
  .object({
    name: z.string().min(1).max(100),
    goal: z.string().min(1).max(120).optional().nullable(),
    instagramAccountId: z.string().min(1).optional().nullable(),
    postId: z.string().min(1).optional().nullable(),
    postUrl: z.string().url().optional().nullable(),
    pendingNextReel: z.boolean().optional().default(false),
    matchAnyPost: z.boolean().optional().default(false),
    keywords: z.array(z.string().min(1).max(50)).max(10).optional().default([]),
    matchAnyWord: z.boolean().optional().default(false),
    dmTriggerEnabled: z.boolean().optional().default(false),
    dmMessage: z.string().min(1).max(1000),
    openingDmEnabled: z.boolean().optional().default(false),
    openingDmMessage: z.string().max(1000).optional().nullable(),
    // The UI caps this at 64 characters; MCP enforces its own 20-char limit.
    openingDmButtonLabel: z.string().max(64).optional().nullable(),
    openingDmReadFallback: z.boolean().optional().default(true),
    linkButtonLabel: z.string().max(20).optional().nullable(),
    links: z.array(campaignLinkInputSchema).max(MAX_CAMPAIGN_LINKS).optional(),
    requireFollow: z.boolean().optional().default(false),
    followPromptMessage: z.string().max(1000).optional().nullable(),
    followPromptButtonLabel: z.string().max(20).optional().nullable(),
    followUpEnabled: z.boolean().optional().default(false),
    followUpMessage: z.string().max(1000).optional().nullable(),
    // Minutes to wait before the follow-up. Capped at 24h so it stays inside
    // Instagram's messaging window.
    followUpDelayMinutes: z.number().int().min(0).max(1440).optional().default(0),
    publicReplyEnabled: z.boolean().optional().default(false),
    publicReplyMessage: z.string().max(1000).optional().nullable(),
    publicReplyMessages: z
      .array(z.string().max(1000))
      .max(10)
      .optional()
      .default([]),
    // Empty string means "no tracked link"; a URL sets one.
    trackedDestinationUrl: z
      .union([z.string().url(), z.literal("")])
      .optional()
      .nullable(),
    // Optional second tracked link, rendered as a second DM button.
    secondaryDestinationUrl: z
      .union([z.string().url(), z.literal("")])
      .optional()
      .nullable(),
    secondaryButtonLabel: z.string().max(20).optional().nullable(),
    isActive: z.boolean().optional().default(true),
    wholeWordMatch: z.boolean().optional().default(true),
  })
  // A campaign must target a specific post, any post, or the next reel.
  .refine(
    (d) => d.matchAnyPost || d.pendingNextReel || Boolean(d.postId),
    { message: POST_INVARIANT_MESSAGE, path: ["postId"] }
  )
  // And it must match either specific words or any word.
  .refine((d) => d.matchAnyWord || d.keywords.length >= 1, {
    message: KEYWORDS_INVARIANT_MESSAGE,
    path: ["keywords"],
  })
  // An opening DM needs both a message and a button label.
  .refine(
    (d) =>
      !d.openingDmEnabled ||
      (Boolean(d.openingDmMessage?.trim()) &&
        Boolean(d.openingDmButtonLabel?.trim())),
    {
      message: OPENING_DM_INVARIANT_MESSAGE,
      path: ["openingDmMessage"],
    }
  )
  .refine(linksDoNotMixWithLegacyFields, {
    message: LEGACY_LINK_FIELDS_MESSAGE,
    path: ["links"],
  });

export const updateCampaignSchema = z
  .object({
    name: z.string().min(1).max(100).optional(),
    goal: z.string().min(1).max(120).optional().nullable(),
    instagramAccountId: z.string().min(1).optional(),
    postId: z.string().min(1).optional().nullable(),
    postUrl: z.string().url().optional().nullable(),
    pendingNextReel: z.boolean().optional(),
    matchAnyPost: z.boolean().optional(),
    keywords: z.array(z.string().min(1).max(50)).max(10).optional(),
    matchAnyWord: z.boolean().optional(),
    dmTriggerEnabled: z.boolean().optional(),
    dmMessage: z.string().min(1).max(1000).optional(),
    openingDmEnabled: z.boolean().optional(),
    openingDmMessage: z.string().max(1000).optional().nullable(),
    openingDmButtonLabel: z.string().max(64).optional().nullable(),
    openingDmReadFallback: z.boolean().optional(),
    linkButtonLabel: z.string().max(20).optional().nullable(),
    links: z.array(campaignLinkInputSchema).max(MAX_CAMPAIGN_LINKS).optional(),
    requireFollow: z.boolean().optional(),
    followPromptMessage: z.string().max(1000).optional().nullable(),
    followPromptButtonLabel: z.string().max(20).optional().nullable(),
    followUpEnabled: z.boolean().optional(),
    followUpMessage: z.string().max(1000).optional().nullable(),
    followUpDelayMinutes: z.number().int().min(0).max(1440).optional(),
    publicReplyEnabled: z.boolean().optional(),
    publicReplyMessage: z.string().max(1000).optional().nullable(),
    publicReplyMessages: z.array(z.string().max(1000)).max(10).optional(),
    isActive: z.boolean().optional(),
    wholeWordMatch: z.boolean().optional(),
    reportShareEnabled: z.boolean().optional(),
    // Empty string clears the tracked link; a URL updates/creates it; undefined
    // leaves it unchanged.
    trackedDestinationUrl: z
      .union([z.string().url(), z.literal("")])
      .optional()
      .nullable(),
    // Same semantics for the optional second tracked link / DM button.
    secondaryDestinationUrl: z
      .union([z.string().url(), z.literal("")])
      .optional()
      .nullable(),
    secondaryButtonLabel: z.string().max(20).optional().nullable(),
  })
  .refine(linksDoNotMixWithLegacyFields, {
    message: LEGACY_LINK_FIELDS_MESSAGE,
    path: ["links"],
  });

export type CampaignLinkInput = z.infer<typeof campaignLinkInputSchema>;
export type CreateCampaignInput = z.infer<typeof createCampaignSchema>;
export type UpdateCampaignInput = z.infer<typeof updateCampaignSchema>;

// The stored fields the update invariants read. Every field is optional so a
// caller can pass a patch that only carries the keys it changes.
export type CampaignInvariantFields = {
  postId?: string | null;
  matchAnyPost?: boolean | null;
  pendingNextReel?: boolean | null;
  keywords?: string[] | null;
  matchAnyWord?: boolean | null;
  openingDmEnabled?: boolean | null;
  openingDmMessage?: string | null;
  openingDmButtonLabel?: string | null;
};

// A campaign patch carries fields the invariants do not read (for example
// `isActive`); only the groups above are checked.
export type CampaignInvariantPatch = CampaignInvariantFields & {
  [key: string]: unknown;
};

export type CampaignInvariantError = {
  formErrors: string[];
  fieldErrors: Record<string, string[]>;
};

function mergedValue<K extends keyof CampaignInvariantFields>(
  patch: CampaignInvariantPatch,
  existing: CampaignInvariantFields,
  key: K
) {
  return patch[key] !== undefined ? patch[key] : existing[key];
}

/**
 * Check the invariants a `PATCH` could break, on the campaign as it would be
 * after the patch, and only for the groups the patch touches. A patch that only
 * flips `isActive` must keep saving an old campaign that predates these rules.
 *
 * Returns `null` when the result is valid, or a Zod-style flattened error.
 */
export function validatePatchedCampaignInvariants(
  existing: CampaignInvariantFields,
  patch: CampaignInvariantPatch
): CampaignInvariantError | null {
  const fieldErrors: Record<string, string[]> = {};

  const touchesPost =
    patch.postId !== undefined ||
    patch.matchAnyPost !== undefined ||
    patch.pendingNextReel !== undefined;
  if (touchesPost) {
    const matchAnyPost = mergedValue(patch, existing, "matchAnyPost");
    const pendingNextReel = mergedValue(patch, existing, "pendingNextReel");
    const postId = mergedValue(patch, existing, "postId");
    if (!matchAnyPost && !pendingNextReel && !postId) {
      fieldErrors.postId = [POST_INVARIANT_MESSAGE];
    }
  }

  const touchesKeywords =
    patch.keywords !== undefined || patch.matchAnyWord !== undefined;
  if (touchesKeywords) {
    const matchAnyWord = mergedValue(patch, existing, "matchAnyWord");
    const keywords = mergedValue(patch, existing, "keywords");
    if (!matchAnyWord && (keywords?.length ?? 0) < 1) {
      fieldErrors.keywords = [KEYWORDS_INVARIANT_MESSAGE];
    }
  }

  const touchesOpeningDm =
    patch.openingDmEnabled !== undefined ||
    patch.openingDmMessage !== undefined ||
    patch.openingDmButtonLabel !== undefined;
  if (touchesOpeningDm) {
    const openingDmEnabled = mergedValue(patch, existing, "openingDmEnabled");
    const openingDmMessage = mergedValue(patch, existing, "openingDmMessage");
    const openingDmButtonLabel = mergedValue(
      patch,
      existing,
      "openingDmButtonLabel"
    );
    if (
      openingDmEnabled &&
      (!openingDmMessage?.trim() || !openingDmButtonLabel?.trim())
    ) {
      fieldErrors.openingDmMessage = [OPENING_DM_INVARIANT_MESSAGE];
    }
  }

  return Object.keys(fieldErrors).length === 0
    ? null
    : { formErrors: [], fieldErrors };
}
