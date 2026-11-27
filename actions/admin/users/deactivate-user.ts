"use server";
import { prismadb } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import {
  requireRole,
  AuthenticationError,
  AuthorizationError,
} from "@/lib/authz";

export const deactivateUser = async (userId: string) => {
  let actor;
  try {
    actor = await requireRole(["admin"]);
  } catch (e) {
    if (e instanceof AuthenticationError) return { error: "Unauthorized" };
    if (e instanceof AuthorizationError) return { error: "Forbidden" };
    throw e;
  }

  if (!userId) return { error: "userId is required" };
  if (userId === actor.id) {
    return { error: "Cannot deactivate your own account" };
  }

  try {
    if (actor.organization_id) {
      const target = await prismadb.users.findUnique({
        where: { id: userId },
        select: { organization_id: true },
      });
      if (!target || target.organization_id !== actor.organization_id) {
        return { error: "Forbidden" };
      }
    }

    const user = await prismadb.users.update({
      where: { id: userId },
      data: { userStatus: "INACTIVE" },
      select: {
        id: true,
        name: true,
        email: true,
        avatar: true,
        role: true,
        userLanguage: true,
        userStatus: true,
        lastLoginAt: true,
      },
    });
    revalidatePath("/[locale]/(routes)/admin", "page");
    return { data: user };
  } catch (error) {
    console.log("[DEACTIVATE_USER]", error);
    return { error: "Failed to deactivate user" };
  }
};
