import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockPrisma, mockGetCurrentWorkspaceContext } = vi.hoisted(() => {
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
    mockGetCurrentWorkspaceContext: vi.fn(),
  };
});

vi.mock("@/lib/db/client", () => ({
  prisma: mockPrisma,
}));

vi.mock("@/lib/auth", () => ({
  getCurrentWorkspaceId: vi.fn(),
}));

vi.mock("@/lib/workspace-access", () => ({
  canManageWorkspace: (role: string) => role === "OWNER" || role === "ADMIN",
  getCurrentWorkspaceContext: mockGetCurrentWorkspaceContext,
}));

import { PATCH, POST } from "../app/api/automations/route";

const WORKSPACE = "workspace_123";
const ACCOUNT = "account_123";
const CAMPAIGN = "automation_123";

function postRequest(body: unknown) {
  return new NextRequest("https://example.com/api/automations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function patchRequest(body: unknown, id: string | null = CAMPAIGN) {
  const query = id === null ? "" : `?id=${id}`;
  return new NextRequest(`https://example.com/api/automations${query}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function createInput(overrides: Record<string, unknown> = {}) {
  return {
    name: "Lead magnet",
    postId: "post_123",
    keywords: ["guide"],
    dmMessage: "Here is the link",
    ...overrides,
  };
}

// A campaign created before the shared invariants existed: the opening DM is
// enabled without a button label. A patch that only flips `isActive` must
// still save it.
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
  mockGetCurrentWorkspaceContext.mockResolvedValue({
    workspaceId: WORKSPACE,
    role: "OWNER",
  });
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

describe("POST /api/automations", () => {
  it("creates a campaign and answers 201 with the stored record", async () => {
    const response = await POST(postRequest(createInput()));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.success).toBe(true);
    expect(body.data).toMatchObject({
      id: "automation_new",
      name: "Lead magnet",
      workspaceId: WORKSPACE,
      instagramAccountId: ACCOUNT,
    });
    expect(mockPrisma.automation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          workspaceId: WORKSPACE,
          instagramAccountId: ACCOUNT,
        }),
      })
    );
  });

  it("answers 400 with the flattened details for an invalid body", async () => {
    const response = await POST(postRequest({}));
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toMatchObject({
      success: false,
      error: "Invalid input",
      details: { formErrors: expect.any(Array), fieldErrors: expect.any(Object) },
    });
    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });

  it("answers 403 for a member and writes nothing", async () => {
    mockGetCurrentWorkspaceContext.mockResolvedValue({
      workspaceId: WORKSPACE,
      role: "MEMBER",
    });

    const response = await POST(postRequest(createInput()));
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body).toEqual({
      success: false,
      error: "Only owners and admins can create campaigns",
    });
    expect(mockPrisma.automation.create).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/automations", () => {
  it("saves an isActive patch on an old campaign with an incomplete opening DM", async () => {
    const response = await PATCH(patchRequest({ isActive: false }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({
      success: true,
      data: { id: CAMPAIGN, isActive: false },
    });
    expect(mockPrisma.automation.update).toHaveBeenCalledWith({
      where: { id: CAMPAIGN },
      data: { isActive: false },
    });
  });

  it("answers 400 when the campaign ID is missing", async () => {
    const response = await PATCH(patchRequest({ isActive: false }, null));
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body).toEqual({
      success: false,
      error: "Missing campaign ID",
    });
    expect(mockPrisma.automation.update).not.toHaveBeenCalled();
  });

  it("answers 404 when the campaign is outside the workspace", async () => {
    mockPrisma.automation.findFirst.mockResolvedValue(null);

    const response = await PATCH(patchRequest({ isActive: false }));
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body).toEqual({
      success: false,
      error: "Campaign not found",
    });
    expect(mockPrisma.automation.update).not.toHaveBeenCalled();
  });
});
