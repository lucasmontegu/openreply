import { prisma } from "@/lib/db/client";
import {
  buildCampaignLinksFromList,
  buildInitialCampaignLinks,
  DEFAULT_LINK_BUTTON_LABEL,
  replaceCampaignLinks,
  syncCampaignLinks,
} from "@/lib/campaigns/links";
import {
  createCampaignSchema,
  updateCampaignSchema,
  validatePatchedCampaignInvariants,
} from "@/lib/campaigns/schema";
import { generateReportShareSlug } from "@/lib/reports/share";

export class CampaignServiceError extends Error {
  constructor(
    message: string,
    public status: 400 | 404,
    public details?: unknown
  ) {
    super(message);
    this.name = "CampaignServiceError";
  }
}

/**
 * Create a campaign for a workspace, resolving the Instagram account and
 * normalizing the fields that depend on each other. Either an ordered `links`
 * list or the legacy primary/secondary link fields build the tracked links.
 */
export async function createCampaign(workspaceId: string, input: unknown) {
  const parsed = createCampaignSchema.safeParse(input);
  if (!parsed.success) {
    throw new CampaignServiceError("Invalid input", 400, parsed.error.flatten());
  }

  const requestedInstagramAccountId =
    parsed.data.instagramAccountId && parsed.data.instagramAccountId !== "all"
      ? parsed.data.instagramAccountId
      : null;

  const [workspace, instagramAccount] = await Promise.all([
    prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true },
    }),
    requestedInstagramAccountId
      ? prisma.instagramAccount.findFirst({
          where: { id: requestedInstagramAccountId, workspaceId },
        })
      : prisma.instagramAccount.findFirst({
          where: { workspaceId },
          orderBy: { connectedAt: "desc" },
        }),
  ]);

  if (!workspace) {
    throw new CampaignServiceError("Workspace not found", 404);
  }

  if (!instagramAccount) {
    throw new CampaignServiceError(
      "Connect Instagram before creating campaigns",
      400
    );
  }

  const links = parsed.data.links;
  const linkCreates =
    links !== undefined
      ? buildCampaignLinksFromList({ workspaceId, links })
      : buildInitialCampaignLinks({
          workspaceId,
          primaryUrl: parsed.data.trackedDestinationUrl,
          secondaryUrl: parsed.data.secondaryDestinationUrl,
          secondaryLabel: parsed.data.secondaryButtonLabel,
        });

  const linkButtonLabel =
    links !== undefined
      ? links[0]
        ? links[0].label?.trim() || DEFAULT_LINK_BUTTON_LABEL
        : null
      : parsed.data.linkButtonLabel || null;

  const { pendingNextReel, matchAnyPost, matchAnyWord, openingDmEnabled } =
    parsed.data;
  // A post is only stored for the "specific post" trigger.
  const isSpecificPost = !pendingNextReel && !matchAnyPost;
  const publicReplyList = (
    parsed.data.publicReplyMessages.length > 0
      ? parsed.data.publicReplyMessages
      : parsed.data.publicReplyMessage
        ? [parsed.data.publicReplyMessage]
        : []
  )
    .map((m) => m.trim())
    .filter(Boolean);

  return prisma.automation.create({
    data: {
      name: parsed.data.name,
      goal: parsed.data.goal,
      // A next-reel campaign has no post yet; the cron binds it once a reel is posted.
      postId: isSpecificPost ? parsed.data.postId : null,
      postUrl: isSpecificPost ? parsed.data.postUrl : null,
      pendingNextReel,
      matchAnyPost,
      keywords: matchAnyWord ? [] : parsed.data.keywords,
      matchAnyWord,
      dmTriggerEnabled: parsed.data.dmTriggerEnabled,
      dmMessage: parsed.data.dmMessage,
      openingDmEnabled,
      openingDmMessage: openingDmEnabled
        ? parsed.data.openingDmMessage || null
        : null,
      openingDmButtonLabel: openingDmEnabled
        ? parsed.data.openingDmButtonLabel || null
        : null,
      openingDmReadFallback: parsed.data.openingDmReadFallback,
      linkButtonLabel,
      requireFollow: parsed.data.requireFollow,
      followPromptMessage: parsed.data.requireFollow
        ? parsed.data.followPromptMessage || null
        : null,
      followPromptButtonLabel: parsed.data.requireFollow
        ? parsed.data.followPromptButtonLabel || null
        : null,
      followUpEnabled: parsed.data.followUpEnabled,
      followUpMessage: parsed.data.followUpEnabled
        ? parsed.data.followUpMessage || null
        : null,
      followUpDelayMinutes: parsed.data.followUpEnabled
        ? parsed.data.followUpDelayMinutes
        : 0,
      publicReplyEnabled: parsed.data.publicReplyEnabled,
      publicReplyMessages: parsed.data.publicReplyEnabled
        ? publicReplyList
        : [],
      publicReplyMessage: parsed.data.publicReplyEnabled
        ? publicReplyList[0] ?? parsed.data.publicReplyMessage ?? null
        : null,
      isActive: parsed.data.isActive,
      wholeWordMatch: parsed.data.wholeWordMatch,
      workspaceId,
      instagramAccountId: instagramAccount.id,
      reportShareSlug: generateReportShareSlug(),
      ...(linkCreates.length > 0
        ? { trackedLinks: { create: linkCreates } }
        : {}),
    },
    include: {
      trackedLinks: true,
    },
  });
}

/**
 * Apply a partial update to a campaign in `workspaceId`. Dependent fields are
 * normalized before the invariant check, and either the ordered `links` list or
 * the legacy link fields rewrite the tracked links in the same transaction.
 */
export async function updateCampaign(
  workspaceId: string,
  id: string,
  input: unknown
) {
  const parsed = updateCampaignSchema.safeParse(input);
  if (!parsed.success) {
    throw new CampaignServiceError("Invalid input", 400, parsed.error.flatten());
  }

  const existing = await prisma.automation.findFirst({
    where: { id, workspaceId },
  });

  if (!existing) {
    throw new CampaignServiceError("Campaign not found", 404);
  }

  const {
    trackedDestinationUrl,
    secondaryDestinationUrl,
    secondaryButtonLabel,
    links,
    ...automationData
  } = parsed.data;

  // Moving a campaign to another account: it must be one of this workspace's.
  if (
    automationData.instagramAccountId !== undefined &&
    automationData.instagramAccountId !== existing.instagramAccountId
  ) {
    const account = await prisma.instagramAccount.findFirst({
      where: { id: automationData.instagramAccountId, workspaceId },
      select: { id: true },
    });
    if (!account) {
      throw new CampaignServiceError("Instagram account not found", 404);
    }
  }

  // Keep dependent fields consistent: any-word clears keywords; a disabled
  // opening DM clears its message and button.
  if (automationData.matchAnyWord === true) automationData.keywords = [];
  if (automationData.openingDmEnabled === false) {
    automationData.openingDmMessage = null;
    automationData.openingDmButtonLabel = null;
  }
  if (automationData.requireFollow === false) {
    automationData.followPromptMessage = null;
    automationData.followPromptButtonLabel = null;
  }
  if (automationData.followUpEnabled === false) {
    automationData.followUpMessage = null;
    automationData.followUpDelayMinutes = 0;
  }
  // Any-post / next-reel campaigns carry no specific post.
  if (
    automationData.matchAnyPost === true ||
    automationData.pendingNextReel === true
  ) {
    automationData.postId = null;
    automationData.postUrl = null;
  }
  // Keep the public-reply variations list and the legacy single field in sync.
  if (automationData.publicReplyMessages !== undefined) {
    const list = automationData.publicReplyMessages
      .map((m) => m.trim())
      .filter(Boolean);
    automationData.publicReplyMessages = list;
    automationData.publicReplyMessage = list[0] ?? null;
  }
  if (automationData.publicReplyEnabled === false) {
    automationData.publicReplyMessages = [];
    automationData.publicReplyMessage = null;
  }

  // Only the groups the patch touches are checked, so a save that does not
  // touch the post, keywords or opening DM keeps an old campaign saveable.
  const invariantError = validatePatchedCampaignInvariants(
    existing,
    automationData
  );
  if (invariantError) {
    throw new CampaignServiceError("Invalid input", 400, invariantError);
  }

  if (links !== undefined) {
    automationData.linkButtonLabel = links[0]
      ? links[0].label?.trim() || DEFAULT_LINK_BUTTON_LABEL
      : null;
  }

  // One transaction, so a save never lands half applied. Updating the campaign
  // first locks its row, which makes a second save of the same campaign wait
  // for this one before it reads the links.
  return prisma.$transaction(async (tx) => {
    const campaign = await tx.automation.update({
      where: { id },
      data: automationData,
    });

    if (links !== undefined) {
      await replaceCampaignLinks(tx, { workspaceId, automationId: id, links });
    } else {
      await syncCampaignLinks(tx, {
        workspaceId,
        automationId: id,
        primaryUrl: trackedDestinationUrl,
        secondaryUrl: secondaryDestinationUrl,
        secondaryLabel: secondaryButtonLabel,
      });
    }

    return campaign;
  });
}
