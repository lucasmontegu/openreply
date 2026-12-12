import type { Prisma } from "@/app/generated/prisma/client";
import { TRACKED_LINK_ORDER } from "@/lib/tracking/link-order";
import { generateTrackedLinkSlug } from "@/lib/tracking/server";

// The primary button's title is stored on the campaign as `linkButtonLabel`,
// so the primary link's own label is only a placeholder. Every later link
// stores its button title in `label`.
export const PRIMARY_LINK_LABEL = "Primary campaign link";
export const DEFAULT_LINK_BUTTON_LABEL = "Open link";
// Meta allows three buttons in a DM, so a campaign tracks at most three links.
export const MAX_CAMPAIGN_LINKS = 3;

type CampaignLinkInput = { url: string; label?: string | null };

function assertCampaignLinkLimit(links: { length: number }) {
  if (links.length > MAX_CAMPAIGN_LINKS) {
    throw new Error(
      `A campaign allows at most ${MAX_CAMPAIGN_LINKS} tracked links`
    );
  }
}

function campaignLinkLabel(link: CampaignLinkInput, position: number) {
  return position === 0
    ? PRIMARY_LINK_LABEL
    : link.label?.trim() || DEFAULT_LINK_BUTTON_LABEL;
}

type LinkFields = {
  // For each URL: a URL sets the link, an empty string removes it, and null or
  // undefined leaves it untouched.
  primaryUrl?: string | null;
  secondaryUrl?: string | null;
  secondaryLabel?: string | null;
};

/**
 * The tracked links for a new campaign, numbered in button order.
 */
export function buildInitialCampaignLinks({
  workspaceId,
  primaryUrl,
  secondaryUrl,
  secondaryLabel,
}: LinkFields & { workspaceId: string }) {
  const links: {
    workspaceId: string;
    slug: string;
    label: string;
    destinationUrl: string;
  }[] = [];

  if (primaryUrl) {
    links.push({
      workspaceId,
      slug: generateTrackedLinkSlug(),
      label: PRIMARY_LINK_LABEL,
      destinationUrl: primaryUrl,
    });
  }
  if (secondaryUrl) {
    links.push({
      workspaceId,
      slug: generateTrackedLinkSlug(),
      label: secondaryLabel?.trim() || DEFAULT_LINK_BUTTON_LABEL,
      destinationUrl: secondaryUrl,
    });
  }

  return links.map((link, position) => ({ ...link, position }));
}

/**
 * The tracked links for a new campaign built from an ordered list of URLs,
 * where the position in the list is the button order. The first link's title is
 * stored on the campaign, so its label is only a placeholder.
 */
export function buildCampaignLinksFromList({
  workspaceId,
  links,
}: {
  workspaceId: string;
  links: CampaignLinkInput[];
}) {
  assertCampaignLinkLimit(links);

  return links.map((link, position) => ({
    workspaceId,
    slug: generateTrackedLinkSlug(),
    label: campaignLinkLabel(link, position),
    destinationUrl: link.url,
    position,
  }));
}

type StoredLink = { id: string; position: number };

/**
 * Apply a campaign save to its tracked links. The first link is the primary
 * button, the second is the second button, and any after that are kept as
 * they are.
 *
 * The links are read once, before anything is written, and every change
 * targets a link by id. Reading them again after a write is what used to go
 * wrong: an update moves a row on disk, so when both links shared a createdAt
 * the second read could return them swapped, and the second button's URL was
 * written over the first link.
 *
 * Positions are then renumbered to match the result, which closes the gap a
 * removed link leaves and repairs links an older build wrote without one.
 *
 * Call it in the same transaction as the campaign update, after it. That
 * update locks the campaign row until the transaction ends, so two saves of
 * one campaign run one after the other and cannot both create the same
 * missing link.
 */
export async function syncCampaignLinks(
  tx: Prisma.TransactionClient,
  {
    workspaceId,
    automationId,
    primaryUrl,
    secondaryUrl,
    secondaryLabel,
  }: LinkFields & { workspaceId: string; automationId: string }
) {
  const primaryChanged = primaryUrl !== undefined && primaryUrl !== null;
  const secondaryChanged = secondaryUrl !== undefined && secondaryUrl !== null;
  if (!primaryChanged && !secondaryChanged) return;

  const [primary, secondary, ...rest] = await tx.trackedLink.findMany({
    where: { automationId },
    orderBy: TRACKED_LINK_ORDER,
    select: { id: true, position: true },
  });

  let first: StoredLink | undefined = primary;
  if (primaryChanged) {
    if (primaryUrl === "") {
      if (primary) {
        await tx.trackedLink.delete({ where: { id: primary.id } });
      }
      first = undefined;
    } else if (primary) {
      await tx.trackedLink.update({
        where: { id: primary.id },
        data: { destinationUrl: primaryUrl },
      });
    } else {
      first = await tx.trackedLink.create({
        data: {
          workspaceId,
          automationId,
          slug: generateTrackedLinkSlug(),
          label: PRIMARY_LINK_LABEL,
          destinationUrl: primaryUrl,
          position: 0,
        },
        select: { id: true, position: true },
      });
    }
  }

  let second: StoredLink | undefined = secondary;
  if (secondaryChanged) {
    const label = secondaryLabel?.trim() || DEFAULT_LINK_BUTTON_LABEL;

    if (secondaryUrl === "") {
      if (secondary) {
        await tx.trackedLink.delete({ where: { id: secondary.id } });
      }
      second = undefined;
    } else if (secondary) {
      await tx.trackedLink.update({
        where: { id: secondary.id },
        data: { destinationUrl: secondaryUrl, label },
      });
    } else {
      second = await tx.trackedLink.create({
        data: {
          workspaceId,
          automationId,
          slug: generateTrackedLinkSlug(),
          label,
          destinationUrl: secondaryUrl,
          position: first ? 1 : 0,
        },
        select: { id: true, position: true },
      });
    }
  }

  const ordered = [first, second, ...rest].filter(
    (link): link is StoredLink => link !== undefined
  );
  for (const [position, link] of ordered.entries()) {
    if (link.position !== position) {
      await tx.trackedLink.update({
        where: { id: link.id },
        data: { position },
      });
    }
  }
}

/**
 * Replace a campaign's tracked links with an ordered list, where the list
 * index is the button position. Links at positions that already exist are
 * updated in place, so they keep their id, slug and clicks; links past the end
 * of the list are deleted.
 *
 * The links are read once, before anything is written, from their positions
 * alone. Every change then targets a link by id, so a write that moves a row
 * cannot change which link the next write touches.
 *
 * Call it in the same transaction as the campaign update, after it. That
 * update locks the campaign row until the transaction ends, so two saves of one
 * campaign run one after the other and cannot both create the same missing link.
 */
export async function replaceCampaignLinks(
  tx: Prisma.TransactionClient,
  {
    workspaceId,
    automationId,
    links,
  }: {
    workspaceId: string;
    automationId: string;
    links: CampaignLinkInput[];
  }
) {
  assertCampaignLinkLimit(links);

  const existing = await tx.trackedLink.findMany({
    where: { automationId },
    orderBy: TRACKED_LINK_ORDER,
    select: { id: true, position: true },
  });

  for (const [position, link] of links.entries()) {
    const data = {
      destinationUrl: link.url,
      label: campaignLinkLabel(link, position),
    };
    const current = existing[position];

    if (current) {
      await tx.trackedLink.update({
        where: { id: current.id },
        data: current.position === position ? data : { ...data, position },
      });
    } else {
      await tx.trackedLink.create({
        data: {
          workspaceId,
          automationId,
          slug: generateTrackedLinkSlug(),
          ...data,
          position,
        },
      });
    }
  }

  for (const link of existing.slice(links.length)) {
    await tx.trackedLink.delete({ where: { id: link.id } });
  }
}
