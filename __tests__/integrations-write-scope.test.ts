import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  keys: { create: vi.fn() },
  context: vi.fn(),
}));
vi.mock("@/lib/db/client", () => ({ prisma: { serviceKey: state.keys } }));
vi.mock("@/lib/workspace-access", () => ({
  getCurrentWorkspaceContext: state.context,
  canManageWorkspace: (role: string) => ["OWNER", "ADMIN"].includes(role),
}));

import { SERVICE_SCOPES } from "../lib/integrations/scopes";
import { POST as createKey } from "../app/api/integrations/keys/route";

const request = (body: unknown, extra = {}) =>
  new Request("https://example.test/api/integrations/keys", {
    method: "POST",
    headers: { "content-type": "application/json", ...extra },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  state.context.mockResolvedValue({ workspaceId: "workspace", role: "ADMIN" });
  state.keys.create.mockImplementation(async ({ data }) => ({
    id: "new",
    name: data.name,
    scopes: data.scopes,
    expiresAt: data.expiresAt,
  }));
});

describe("service key scopes", () => {
  it("declares exactly the read and write scopes", () => {
    expect(SERVICE_SCOPES).toEqual(["campaigns:read", "campaigns:write"]);
  });

  it("creates a read-only key", async () => {
    const response = await createKey(request({ name: "Reader", scopes: ["campaigns:read"] }));
    expect(response.status).toBe(201);
    expect(state.keys.create.mock.calls[0][0].data.scopes).toEqual(["campaigns:read"]);
  });

  it.each([
    ["read then write", ["campaigns:read", "campaigns:write"]],
    ["write then read", ["campaigns:write", "campaigns:read"]],
  ])("creates a read and write key when scopes arrive %s", async (_label, scopes) => {
    const response = await createKey(request({ name: "Writer", scopes }));
    expect(response.status).toBe(201);
    expect(new Set(state.keys.create.mock.calls[0][0].data.scopes)).toEqual(
      new Set(["campaigns:read", "campaigns:write"]),
    );
  });

  it("rejects a write-only key without writing to the database", async () => {
    const response = await createKey(request({ name: "Writer", scopes: ["campaigns:write"] }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Invalid key configuration");
    expect(state.keys.create).not.toHaveBeenCalled();
  });

  it.each([
    ["an unknown scope", ["drafts:write"]],
    ["an empty scope list", []],
    ["more than two scopes", ["campaigns:read", "campaigns:write", "campaigns:write"]],
  ])("rejects %s without writing to the database", async (_label, scopes) => {
    const response = await createKey(request({ name: "Reader", scopes }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Invalid key configuration");
    expect(state.keys.create).not.toHaveBeenCalled();
  });

  it("requires an admin or owner to create a key", async () => {
    state.context.mockResolvedValue({ workspaceId: "workspace", role: "MEMBER" });
    const response = await createKey(request({ name: "Writer", scopes: ["campaigns:read", "campaigns:write"] }));
    expect(response.status).toBe(403);
    expect(state.keys.create).not.toHaveBeenCalled();
  });
});
