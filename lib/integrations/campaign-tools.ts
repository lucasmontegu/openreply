import { z } from "zod";
import { MAX_CAMPAIGN_LINKS } from "@/lib/campaigns/links";
import { campaignLinkInputSchema } from "@/lib/campaigns/schema";
import {
  CampaignServiceError,
  createCampaign,
  updateCampaign,
} from "@/lib/campaigns/service";
import { prisma } from "@/lib/db/client";
import { requireScope, type ServiceContext } from "./auth";
import { getCampaign } from "./campaigns";
import { ApiError } from "./http";

export type McpLocale = "es" | "en";
export const DEFAULT_MCP_LOCALE = "es" as const;

type LocaleDefaults = {
  openingDmButtonLabel: string;
  openingDmMessage: string;
  linkButtonLabel: string;
};

/**
 * Copy the MCP layer writes when the client sends no text: the opening DM of a
 * `click_to_reveal` campaign and the label of its single link button. Explicit
 * client text always wins. UI and worker defaults stay untouched.
 */
export const MCP_LOCALE_DEFAULTS: Record<McpLocale, LocaleDefaults> = {
  es: {
    openingDmButtonLabel: "Obtener el link",
    openingDmMessage:
      "¡Gracias por comentar! Tocá el botón de abajo y te paso el link.",
    linkButtonLabel: "Abrir link",
  },
  en: {
    openingDmButtonLabel: "Send me the link",
    openingDmMessage:
      "Thanks for commenting! Tap the button below and I'll send you the link.",
    linkButtonLabel: "Open link",
  },
};

// Shared field limits. Meta truncates a web_url button title at 20 characters
// and a button-template text at 640, so MCP rejects longer input instead of
// letting the worker shorten it silently.
const nameSchema = z.string().trim().min(1).max(100);
const keywordSchema = z.string().trim().min(1).max(50);
const messageSchema = (max: number) => z.string().trim().min(1).max(max);
const buttonLabelSchema = z.string().trim().min(1).max(20);
const postUrlSchema = z.url({ protocol: /^https?$/ }).max(2048);
const deliveryModeSchema = z.enum(["click_to_reveal", "direct"]);
const postScopeSchema = z.enum(["specific", "any", "next_reel"]);
const defaultLocaleSchema = z.enum(["es", "en"]).optional().default(DEFAULT_MCP_LOCALE);
// The list carries no array-level cap here: a longer list must fail with the
// suggestion about plain text, not with a generic "too big" message.
const linksSchema = z.array(campaignLinkInputSchema);

const writeFields = {
  instagramAccountId: z.string().trim().min(1).max(100),
  name: nameSchema,
  goal: z.string().trim().min(1).max(120),
  postId: z.string().trim().min(1).max(100),
  postUrl: postUrlSchema,
  keywords: z.array(keywordSchema).max(10),
  matchAnyWord: z.boolean(),
  wholeWordMatch: z.boolean(),
  dmTriggerEnabled: z.boolean(),
  dmMessage: messageSchema(1000),
  openingDmMessage: messageSchema(640),
  openingDmButtonLabel: buttonLabelSchema,
  openingDmReadFallback: z.boolean(),
  links: linksSchema,
  requireFollow: z.boolean(),
  followPromptMessage: messageSchema(1000),
  followPromptButtonLabel: buttonLabelSchema,
  followUpEnabled: z.boolean(),
  followUpMessage: messageSchema(1000),
  followUpDelayMinutes: z.number().int().min(0).max(1440),
  publicReplyEnabled: z.boolean(),
  publicReplyMessages: z.array(messageSchema(1000)).max(10),
  isActive: z.boolean(),
};

export const createCampaignMcpSchema = z
  .object({
    instagramAccountId: writeFields.instagramAccountId,
    name: writeFields.name,
    dmMessage: writeFields.dmMessage,
    goal: writeFields.goal.optional(),
    postId: writeFields.postId.optional(),
    postUrl: writeFields.postUrl.optional(),
    keywords: writeFields.keywords.optional(),
    matchAnyWord: writeFields.matchAnyWord.optional().default(false),
    wholeWordMatch: writeFields.wholeWordMatch.optional().default(true),
    dmTriggerEnabled: writeFields.dmTriggerEnabled.optional().default(false),
    openingDmMessage: writeFields.openingDmMessage.optional(),
    openingDmButtonLabel: writeFields.openingDmButtonLabel.optional(),
    openingDmReadFallback: writeFields.openingDmReadFallback
      .optional()
      .default(true),
    links: writeFields.links.optional(),
    requireFollow: writeFields.requireFollow.optional().default(false),
    followPromptMessage: writeFields.followPromptMessage.optional(),
    followPromptButtonLabel: writeFields.followPromptButtonLabel.optional(),
    followUpEnabled: writeFields.followUpEnabled.optional().default(false),
    followUpMessage: writeFields.followUpMessage.optional(),
    followUpDelayMinutes: writeFields.followUpDelayMinutes
      .optional()
      .default(0),
    publicReplyEnabled: writeFields.publicReplyEnabled.optional().default(false),
    publicReplyMessages: writeFields.publicReplyMessages.optional().default([]),
    isActive: writeFields.isActive.optional().default(true),
    postScope: postScopeSchema,
    deliveryMode: deliveryModeSchema,
    defaultLocale: defaultLocaleSchema,
  })
  .strict();

export const updateCampaignMcpSchema = z
  .object({
    id: z.string().trim().min(1).max(100),
    instagramAccountId: writeFields.instagramAccountId.optional(),
    name: writeFields.name.optional(),
    goal: writeFields.goal.optional(),
    postScope: postScopeSchema.optional(),
    postId: writeFields.postId.optional(),
    postUrl: writeFields.postUrl.optional(),
    keywords: writeFields.keywords.optional(),
    matchAnyWord: writeFields.matchAnyWord.optional(),
    wholeWordMatch: writeFields.wholeWordMatch.optional(),
    dmTriggerEnabled: writeFields.dmTriggerEnabled.optional(),
    dmMessage: writeFields.dmMessage.optional(),
    deliveryMode: deliveryModeSchema.optional(),
    openingDmMessage: writeFields.openingDmMessage.optional(),
    openingDmButtonLabel: writeFields.openingDmButtonLabel.optional(),
    openingDmReadFallback: writeFields.openingDmReadFallback.optional(),
    links: writeFields.links.optional(),
    requireFollow: writeFields.requireFollow.optional(),
    followPromptMessage: writeFields.followPromptMessage.optional(),
    followPromptButtonLabel: writeFields.followPromptButtonLabel.optional(),
    followUpEnabled: writeFields.followUpEnabled.optional(),
    followUpMessage: writeFields.followUpMessage.optional(),
    followUpDelayMinutes: writeFields.followUpDelayMinutes.optional(),
    publicReplyEnabled: writeFields.publicReplyEnabled.optional(),
    publicReplyMessages: writeFields.publicReplyMessages.optional(),
    isActive: writeFields.isActive.optional(),
    defaultLocale: defaultLocaleSchema,
  })
  .strict();

export const setCampaignStatusMcpSchema = z
  .object({
    id: z.string().trim().min(1).max(100),
    isActive: z.boolean(),
  })
  .strict();

export type McpCreateInput = z.output<typeof createCampaignMcpSchema>;
export type McpUpdateInput = z.output<typeof updateCampaignMcpSchema>;
export type McpWriteInput = McpCreateInput | McpUpdateInput;

/** The stored fields an update needs to resolve a partial patch. */
export type ExistingCampaignForTool = {
  id: string;
  postId: string | null;
  dmMessage: string;
  openingDmEnabled: boolean;
  openingDmMessage: string | null;
  openingDmButtonLabel: string | null;
  _count: { trackedLinks: number };
};

const LINK_LIMIT_MESSAGE = `Meta allows at most ${MAX_CAMPAIGN_LINKS} buttons. Put extra links in dmMessage as plain text (untracked) or link one resources page, e.g. https://lucasmontegu.com/…`;
const MISSING_LINK_LABEL_MESSAGE =
  "Every button needs a label when you send more than one link";
const CLICK_TO_REVEAL_WITHOUT_LINKS_MESSAGE =
  'click_to_reveal needs at least one tracked link; send deliveryMode "direct" to reply with text only';
const POST_ID_REQUIRED_MESSAGE = 'postScope "specific" needs a postId';
const DM_MESSAGE_TOO_LONG_MESSAGE =
  "dmMessage must be 640 characters or fewer when the campaign sends link buttons";
const DM_MESSAGE_WITH_LINKS_MAX = 640;
const OPENING_DM_MESSAGE_MAX = 640;
const OPENING_DM_BUTTON_MAX = 20;

/** Explicit text beats stored text, which beats the locale default. */
function pickText(
  fallback: string,
  ...candidates: (string | null | undefined)[]
) {
  return candidates.map((value) => value?.trim()).find(Boolean) ?? fallback;
}

/**
 * The opening DM the worker would send right now, using the same condition as
 * `useOpeningDm`: enabled with both texts present.
 */
function storedDeliveryMode(existing?: ExistingCampaignForTool) {
  return existing?.openingDmEnabled === true &&
    Boolean(existing.openingDmMessage?.trim()) &&
    Boolean(existing.openingDmButtonLabel?.trim())
    ? "click_to_reveal"
    : "direct";
}

// The worker truncates these to fit Meta, so an update that would keep an
// oversized stored value has to say which field is too long and how to fix it.
function assertOpeningDmFits(message: string, label: string) {
  if (message.length > OPENING_DM_MESSAGE_MAX) {
    throw new ApiError(
      `The stored opening DM message is ${message.length} characters; Meta allows at most ${OPENING_DM_MESSAGE_MAX}. Send a shorter openingDmMessage with this update.`
    );
  }
  if (label.length > OPENING_DM_BUTTON_MAX) {
    throw new ApiError(
      `The stored opening DM button label is ${label.length} characters; Meta allows at most ${OPENING_DM_BUTTON_MAX}. Send a shorter openingDmButtonLabel with this update.`
    );
  }
}

/**
 * Translate a validated MCP payload into the shared campaign service input:
 * `postScope` becomes the post flags, `deliveryMode` becomes the opening DM
 * fields, and the locale fills the copy the client left out.
 *
 * `existing` is only passed on updates, where a patch may keep the stored post,
 * link count and opening DM texts it does not send.
 */
export function toServiceInput(
  input: McpWriteInput,
  existing?: ExistingCampaignForTool
) {
  const {
    postScope,
    postId,
    deliveryMode,
    links,
    defaultLocale,
    openingDmMessage,
    openingDmButtonLabel,
    ...passthrough
  } = input;
  const locale = MCP_LOCALE_DEFAULTS[defaultLocale];

  if (links !== undefined) {
    if (links.length > MAX_CAMPAIGN_LINKS) throw new ApiError(LINK_LIMIT_MESSAGE);
    if (links.length >= 2 && links.some((link) => !link.label?.trim())) {
      throw new ApiError(MISSING_LINK_LABEL_MESSAGE);
    }
  }

  const serviceInput: Record<string, unknown> = { ...passthrough };
  // `id` only exists on updates and is not part of the service payload.
  delete serviceInput.id;

  // With one link its label is the campaign's button title, so the locale
  // default is applied here; with two or three every label is explicit.
  const normalizedLinks = links?.map((link) => ({
    url: link.url,
    label:
      link.label?.trim() ||
      (links.length === 1 ? locale.linkButtonLabel : undefined),
  }));

  const effectivePostScope =
    postScope ?? (postId !== undefined ? "specific" : undefined);
  if (effectivePostScope === "specific") {
    const resolvedPostId = postId ?? existing?.postId ?? null;
    if (!resolvedPostId) throw new ApiError(POST_ID_REQUIRED_MESSAGE);
    Object.assign(serviceInput, {
      matchAnyPost: false,
      pendingNextReel: false,
      postId: resolvedPostId,
    });
  } else if (effectivePostScope === "any") {
    Object.assign(serviceInput, { matchAnyPost: true, pendingNextReel: false });
  } else if (effectivePostScope === "next_reel") {
    Object.assign(serviceInput, { matchAnyPost: false, pendingNextReel: true });
  }

  const effectiveLinkCount =
    normalizedLinks !== undefined
      ? normalizedLinks.length
      : (existing?._count.trackedLinks ?? 0);

  // A patch without deliveryMode keeps the stored mode. Both the link rule and
  // the text limits apply to the campaign as it will be left, not only to the
  // fields the patch names.
  const effectiveDeliveryMode = deliveryMode ?? storedDeliveryMode(existing);

  if (effectiveDeliveryMode === "click_to_reveal" && effectiveLinkCount < 1) {
    throw new ApiError(CLICK_TO_REVEAL_WITHOUT_LINKS_MESSAGE);
  }

  if (deliveryMode === "click_to_reveal") {
    const message = pickText(
      locale.openingDmMessage,
      openingDmMessage,
      existing?.openingDmMessage
    );
    const label = pickText(
      locale.openingDmButtonLabel,
      openingDmButtonLabel,
      existing?.openingDmButtonLabel
    );
    assertOpeningDmFits(message, label);
    Object.assign(serviceInput, {
      openingDmEnabled: true,
      openingDmMessage: message,
      openingDmButtonLabel: label,
    });
  } else if (deliveryMode === "direct") {
    // The service clears the opening DM texts for a disabled opening DM.
    serviceInput.openingDmEnabled = false;
  } else if (
    effectiveDeliveryMode === "click_to_reveal" &&
    (openingDmMessage !== undefined || openingDmButtonLabel !== undefined)
  ) {
    // Editing one text of an existing click_to_reveal campaign still has to
    // leave both inside Meta's limits, using the stored value for the other.
    const message = pickText(existing?.openingDmMessage ?? "", openingDmMessage);
    const label = pickText(
      existing?.openingDmButtonLabel ?? "",
      openingDmButtonLabel
    );
    assertOpeningDmFits(message, label);
    Object.assign(serviceInput, {
      openingDmMessage: message,
      openingDmButtonLabel: label,
    });
  } else {
    if (openingDmMessage !== undefined) {
      serviceInput.openingDmMessage = openingDmMessage;
    }
    if (openingDmButtonLabel !== undefined) {
      serviceInput.openingDmButtonLabel = openingDmButtonLabel;
    }
  }

  if (normalizedLinks !== undefined) serviceInput.links = normalizedLinks;

  // A DM with buttons is capped at 640 by Meta; without buttons the template
  // limit does not apply, so the service's 1000 still stands.
  const effectiveDmMessage = input.dmMessage ?? existing?.dmMessage ?? "";
  if (
    effectiveLinkCount >= 1 &&
    effectiveDmMessage.length > DM_MESSAGE_WITH_LINKS_MAX
  ) {
    throw new ApiError(
      input.dmMessage === undefined
        ? `The stored dmMessage is ${effectiveDmMessage.length} characters; Meta allows at most ${DM_MESSAGE_WITH_LINKS_MAX} when the campaign sends link buttons. Send a shorter dmMessage with this update.`
        : DM_MESSAGE_TOO_LONG_MESSAGE
    );
  }

  return serviceInput;
}

function parseToolArgs<S extends z.ZodType>(schema: S, args: unknown) {
  const parsed = schema.safeParse(args);
  if (!parsed.success) throw new ApiError("Invalid tool arguments");
  return parsed.data as z.output<S>;
}

function serviceErrorMessage(error: CampaignServiceError) {
  const details = error.details as
    | { formErrors?: string[]; fieldErrors?: Record<string, string[]> }
    | undefined;
  const firstIssue =
    Object.values(details?.fieldErrors ?? {})
      .flat()
      .find(Boolean) ?? details?.formErrors?.find(Boolean);
  return firstIssue ? `${error.message}: ${firstIssue}` : error.message;
}

/** Surface a service rejection as the tool error the MCP route reports. */
async function runService<T>(operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof CampaignServiceError) {
      throw new ApiError(serviceErrorMessage(error), error.status);
    }
    throw error;
  }
}

async function duplicatePostWarnings({
  workspaceId,
  instagramAccountId,
  postId,
  excludeId,
}: {
  workspaceId: string;
  instagramAccountId: string;
  postId: string | null;
  excludeId?: string;
}) {
  if (!postId) return [];
  // Only this workspace and account: the same post on another account is not a
  // conflict.
  const duplicates = await prisma.automation.findMany({
    where: {
      workspaceId,
      instagramAccountId,
      postId,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true, name: true },
  });
  return duplicates.map(
    (duplicate) =>
      `Post ${postId} is already used by campaign "${duplicate.name}" (${duplicate.id})`
  );
}

export async function createCampaignTool(
  context: ServiceContext,
  args: unknown
) {
  requireScope(context, "campaigns:write");
  const input = parseToolArgs(createCampaignMcpSchema, args);

  const account = await prisma.instagramAccount.findFirst({
    where: { id: input.instagramAccountId, workspaceId: context.workspaceId },
    select: { id: true },
  });
  if (!account) throw new ApiError("Instagram account not found", 404);

  const created = await runService(() =>
    createCampaign(context.workspaceId, toServiceInput(input))
  );

  const campaign = await getCampaign(context, created.id);
  const warnings = await duplicatePostWarnings({
    workspaceId: context.workspaceId,
    instagramAccountId: campaign.instagramAccountId,
    postId: campaign.postId,
    // The campaign just created already carries this post, so it is not a
    // duplicate of itself.
    excludeId: created.id,
  });
  return { campaign, warnings };
}

export async function updateCampaignTool(
  context: ServiceContext,
  args: unknown
) {
  requireScope(context, "campaigns:write");
  const input = parseToolArgs(updateCampaignMcpSchema, args);

  const existing = await prisma.automation.findFirst({
    where: { id: input.id, workspaceId: context.workspaceId },
    select: {
      id: true,
      postId: true,
      dmMessage: true,
      openingDmEnabled: true,
      openingDmMessage: true,
      openingDmButtonLabel: true,
      _count: { select: { trackedLinks: true } },
    },
  });
  if (!existing) throw new ApiError("Campaign not found", 404);

  await runService(() =>
    updateCampaign(
      context.workspaceId,
      input.id,
      toServiceInput(input, existing)
    )
  );

  const campaign = await getCampaign(context, input.id);
  const warnings = await duplicatePostWarnings({
    workspaceId: context.workspaceId,
    instagramAccountId: campaign.instagramAccountId,
    postId: campaign.postId,
    excludeId: input.id,
  });
  return { campaign, warnings };
}

export async function setCampaignStatusTool(
  context: ServiceContext,
  args: unknown
) {
  requireScope(context, "campaigns:write");
  const input = parseToolArgs(setCampaignStatusMcpSchema, args);

  const existing = await prisma.automation.findFirst({
    where: { id: input.id, workspaceId: context.workspaceId },
    select: { id: true, isActive: true },
  });
  if (!existing) throw new ApiError("Campaign not found", 404);

  await runService(() =>
    updateCampaign(context.workspaceId, input.id, { isActive: input.isActive })
  );

  return {
    id: input.id,
    isActive: input.isActive,
    changed: existing.isActive !== input.isActive,
  };
}
