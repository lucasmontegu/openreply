import { prisma } from "@/lib/db/client";
import { createInstagramContext, getUserMedia } from "@/lib/instagram/provider";
import { requireScope, type ServiceContext } from "./auth";
import { ApiError } from "./http";

const accountSelect = {
  id: true,
  username: true,
  name: true,
  provider: true,
  connectedAt: true,
} as const;

type CampaignAssignment = { id: string; name: string; isActive: boolean };

export async function listInstagramAccounts(context: ServiceContext) {
  requireScope(context, "campaigns:read");
  return prisma.instagramAccount.findMany({
    where: { workspaceId: context.workspaceId },
    orderBy: { connectedAt: "desc" },
    select: accountSelect,
  });
}

export async function listInstagramPosts(
  context: ServiceContext,
  { instagramAccountId, limit }: { instagramAccountId: string; limit: number },
) {
  requireScope(context, "campaigns:read");
  const account = await prisma.instagramAccount.findFirst({
    where: { id: instagramAccountId, workspaceId: context.workspaceId },
  });
  if (!account) throw new ApiError("Instagram account not found", 404);

  let media;
  try {
    const igContext = await createInstagramContext(account);
    media = await getUserMedia({ context: igContext, limit });
  } catch {
    // Never surface provider errors: they can carry credentials and internals.
    console.error("[MCP Instagram Posts] Failed:", account.id, account.provider);
    throw new ApiError("Failed to fetch Instagram posts", 502);
  }

  const campaigns = await prisma.automation.findMany({
    where: {
      workspaceId: context.workspaceId,
      instagramAccountId,
      OR: [{ postId: { in: media.map((post) => post.id) } }, { matchAnyPost: true }],
    },
    select: { id: true, name: true, isActive: true, postId: true, matchAnyPost: true },
  });

  const assignedByPost = new Map<string, CampaignAssignment[]>();
  const anyPostCampaigns: CampaignAssignment[] = [];
  for (const campaign of campaigns) {
    const projected = { id: campaign.id, name: campaign.name, isActive: campaign.isActive };
    if (campaign.matchAnyPost) anyPostCampaigns.push(projected);
    if (campaign.postId) {
      const assigned = assignedByPost.get(campaign.postId) ?? [];
      assigned.push(projected);
      assignedByPost.set(campaign.postId, assigned);
    }
  }

  return {
    posts: media.map((post) => ({
      id: post.id,
      permalink: post.permalink ?? null,
      caption: post.caption ? post.caption.slice(0, 300) : null,
      mediaType: post.media_type,
      mediaProductType: post.media_product_type ?? null,
      timestamp: post.timestamp,
      assignedCampaigns: assignedByPost.get(post.id) ?? [],
    })),
    anyPostCampaigns,
    limitations:
      account.provider === "ZERNIO"
        ? ["Zernio returns the 25 most recent Instagram posts."]
        : [],
  };
}
