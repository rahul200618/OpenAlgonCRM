jest.mock("@/lib/auth-server", () => ({
  getSession: jest.fn(),
  getUser: jest.fn(),
}));

jest.mock("@/lib/prisma", () => ({
  prismadb: {
    users: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    webhookLog: { create: jest.fn(), update: jest.fn() },
    organization: { update: jest.fn() },
  },
}));

jest.mock("@/lib/storage", () => ({
  storageClient: {},
  R2_BUCKET: "test-bucket",
  R2_PUBLIC_URL: "https://cdn.example.com",
}));

jest.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: jest.fn().mockResolvedValue("https://s3.example.com/signed"),
}));

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

import crypto from "crypto";
import { NextRequest } from "next/server";
import { getSession } from "@/lib/auth-server";
import { prismadb } from "@/lib/prisma";
import { POST as metaPost } from "@/app/api/webhooks/meta/route";
import { POST as whatsappPost } from "@/app/api/webhooks/whatsapp/route";
import { POST as presignedPost } from "@/app/api/upload/presigned-url/route";
import { getBypassUsers, loginBypass } from "@/actions/auth-bypass";
import { updateProfilePhoto } from "@/actions/user/update-profile-photo";
import { toggleOrganizationStatus } from "@/actions/admin/toggle-organization";
import { resetInMemoryRateLimits } from "@/lib/rate-limit";

const mockedGetSession = getSession as jest.MockedFunction<typeof getSession>;

describe("security hardening regressions", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetInMemoryRateLimits();
  });

  it("blocks Meta webhook POST when META_APP_SECRET is set and signature header is omitted", async () => {
    process.env.META_APP_SECRET = "meta-secret";
    const req = new NextRequest("http://localhost/api/webhooks/meta", {
      method: "POST",
      body: JSON.stringify({ entry: [] }),
      headers: { "content-type": "application/json" },
    });

    const res = await metaPost(req);
    expect(res.status).toBe(403);
    expect(prismadb.webhookLog.create).not.toHaveBeenCalled();
  });

  it("accepts Meta webhook POST when HMAC signature matches raw body", async () => {
    process.env.META_APP_SECRET = "meta-secret";
    const payload = JSON.stringify({ entry: [] });
    const sig = `sha256=${crypto
      .createHmac("sha256", "meta-secret")
      .update(payload)
      .digest("hex")}`;
    (prismadb.webhookLog.create as jest.Mock).mockResolvedValue({ id: "log-1" });

    const req = new NextRequest("http://localhost/api/webhooks/meta", {
      method: "POST",
      body: payload,
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256": sig,
      },
    });

    const res = await metaPost(req);
    expect(res.status).toBe(200);
  });

  it("blocks WhatsApp webhook POST when WHATSAPP_APP_SECRET is set and signature is missing", async () => {
    process.env.WHATSAPP_APP_SECRET = "wa-secret";
    const req = new NextRequest("http://localhost/api/webhooks/whatsapp", {
      method: "POST",
      body: JSON.stringify({ entry: [] }),
      headers: { "content-type": "application/json" },
    });

    const res = await whatsappPost(req);
    expect(res.status).toBe(403);
  });

  it("prevents extension spoofing in presigned upload URLs and scopes key by org", async () => {
    mockedGetSession.mockResolvedValue({
      user: { id: "user-1", organization_id: "org-1" },
    } as any);

    const req = new NextRequest("http://localhost/api/upload/presigned-url", {
      method: "POST",
      body: JSON.stringify({
        filename: "../../evil.html",
        contentType: "image/jpeg",
        folder: "avatars",
      }),
      headers: { "content-type": "application/json" },
    });

    const res = await presignedPost(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.key).toMatch(/^avatars\/org-1\/[0-9a-f-]+\.jpg$/);
    expect(data.key).not.toContain(".html");
  });

  it("disables developer bypass actions when ENABLE_DEV_BYPASS is not enabled", async () => {
    delete process.env.ENABLE_DEV_BYPASS;
    expect(await getBypassUsers()).toEqual([]);
    await expect(loginBypass("some-user-id")).rejects.toThrow("Bypass login is disabled.");
  });

  it("blocks unsafe avatar URLs like javascript: URIs", async () => {
    mockedGetSession.mockResolvedValue({ user: { id: "user-1" } } as any);
    await expect(updateProfilePhoto("javascript:alert(1)")).rejects.toThrow(
      "Invalid avatar URL"
    );
    expect(prismadb.users.update).not.toHaveBeenCalled();

    await updateProfilePhoto("https://cdn.example.com/avatar.png");
    expect(prismadb.users.update).toHaveBeenCalledTimes(1);
  });

  it("blocks tenant admin from suspending another organization", async () => {
    mockedGetSession.mockResolvedValue({
      user: {
        id: "admin-1",
        email: "tenant@acme.com",
        role: "admin",
        organization_id: "org-acme",
      },
    } as any);

    const res = await toggleOrganizationStatus("org-other", "suspended");
    expect(res).toEqual({ error: "Forbidden — platform admin access required" });
    expect(prismadb.organization.update).not.toHaveBeenCalled();
  });
});
