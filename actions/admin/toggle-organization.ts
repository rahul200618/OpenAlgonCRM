"use server";

import { getSession } from "@/lib/auth-server";
import { prismadb } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { normalizeEmail } from "@/lib/security";

function isPlatformAdmin(user: {
  role: string;
  email?: string | null;
  organization_id?: string | null;
}): boolean {
  if (user.role === "super_admin" || user.role === "superAdmin") return true;
  if (user.role !== "admin") return false;
  if (!user.organization_id) return true;

  const allowlist = (process.env.PLATFORM_ADMIN_EMAILS || "")
    .split(",")
    .map((e) => normalizeEmail(e))
    .filter(Boolean);
  return Boolean(user.email && allowlist.includes(normalizeEmail(user.email)));
}

export const toggleOrganizationStatus = async (
  organizationId: string,
  status: "active" | "suspended"
) => {
  try {
    const session = await getSession();

    if (
      !session ||
      !session.user ||
      (session.user.role !== "admin" &&
        session.user.role !== "super_admin" &&
        session.user.role !== "superAdmin")
    ) {
      return { error: "Unauthorized" };
    }

    if (!isPlatformAdmin(session.user)) {
      return { error: "Forbidden — platform admin access required" };
    }

    if (!organizationId) {
      return { error: "Organization ID is required" };
    }

    if (status !== "active" && status !== "suspended") {
      return { error: "Invalid status" };
    }

    if (session.user.organization_id === organizationId) {
      return { error: "You cannot suspend your own organization" };
    }

    await prismadb.organization.update({
      where: {
        id: organizationId,
      },
      data: {
        status,
      },
    });

    revalidatePath("/admin/organizations");
    return { success: true };
  } catch (error) {
    console.error("[TOGGLE_ORG_STATUS_ERROR]", error);
    return { error: "Failed to update organization status" };
  }
};
