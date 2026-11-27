"use server";

import { getSession } from "@/lib/auth-server";
import { prismadb } from "@/lib/prisma";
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

export const getOrganizations = async () => {
  try {
    const session = await getSession();

    if (
      !session ||
      !session.user ||
      (session.user.role !== "admin" &&
        session.user.role !== "super_admin" &&
        session.user.role !== "superAdmin")
    ) {
      return [];
    }

    const platformAdmin = isPlatformAdmin(session.user);
    if (!platformAdmin && !session.user.organization_id) {
      return [];
    }

    const organizations = await prismadb.organization.findMany({
      where: platformAdmin ? undefined : { id: session.user.organization_id! },
      include: {
        _count: {
          select: { users: true },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return organizations.map((org: any) => ({
      ...org,
      usersCount: org._count.users,
    }));
  } catch (error) {
    console.error("[GET_ORGANIZATIONS_ERROR]", error);
    return [];
  }
};
