/**
 * Webhook processing — read fallback scheduling.
 *
 * A read receipt for an opening DM schedules the reveal five minutes later, but
 * only for campaigns that still have `openingDmReadFallback` on.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockPrisma, mockQueueAdd } = vi.hoisted(() => ({
  mockPrisma: {
    instagramAccount: { findMany: vi.fn() },
    webhookEvent: { create: vi.fn(), update: vi.fn() },
    dmLog: { findMany: vi.fn() },
  },
  mockQueueAdd: vi.fn(),
}));

vi.mock("@/lib/db/client", () => ({
  prisma: mockPrisma,
}));

vi.mock("@/lib/queue/client", () => ({
  getDMQueue: () => ({ add: mockQueueAdd }),
  MESSAGE_JOB_NAME: "process-message",
  POSTBACK_JOB_NAME: "process-postback",
}));

import { processInstagramWebhook } from "@/lib/queue/process-webhook";

const payload = {
  object: "instagram",
  entry: [
    {
      id: "ig_456",
      time: 1_700_000_000,
      messaging: [
        {
          sender: { id: "commenter_999" },
          recipient: { id: "ig_456" },
          read: { watermark: 1_700_000_000 },
        },
      ],
    },
  ],
};

describe("processInstagramWebhook — opening DM read fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.instagramAccount.findMany.mockResolvedValue([
      { id: "ig_account_row_1", instagramId: "ig_456", workspaceId: "workspace_123" },
    ]);
    mockPrisma.webhookEvent.create.mockResolvedValue({ id: "event_1" });
    mockPrisma.webhookEvent.update.mockResolvedValue({});
    mockPrisma.dmLog.findMany.mockResolvedValue([]);
    mockQueueAdd.mockResolvedValue({});
  });

  it("only looks at campaigns that keep the read fallback enabled", async () => {
    await processInstagramWebhook({
      payload,
      provider: "META",
    });

    expect(mockPrisma.dmLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          automation: expect.objectContaining({
            isActive: true,
            openingDmEnabled: true,
            openingDmReadFallback: true,
          }),
        }),
      })
    );
  });

  it("enqueues nothing when no campaign has the read fallback on", async () => {
    mockPrisma.dmLog.findMany.mockResolvedValue([]);

    await processInstagramWebhook({
      payload,
      provider: "META",
    });

    expect(mockQueueAdd).not.toHaveBeenCalled();
  });

  it("enqueues the postback five minutes out for a matching campaign", async () => {
    mockPrisma.dmLog.findMany.mockResolvedValue([
      { automation: { id: "auto_789" } },
    ]);

    await processInstagramWebhook({
      payload,
      provider: "META",
    });

    expect(mockQueueAdd).toHaveBeenCalledWith(
      "process-postback",
      expect.objectContaining({
        instagramAccountId: "ig_456",
        userId: "commenter_999",
        payload: "reveal:auto_789",
        fallback: true,
      }),
      expect.objectContaining({
        delay: 300_000,
        jobId: "read_fallback_ig_456_commenter_999_auto_789",
      })
    );
  });
});
