"use server";

import { z } from "zod";
import { getSession } from "@/lib/auth-server";
import { prismadb } from "@/lib/prisma";
import { revalidatePath } from "next/cache";

const updateProfileSchema = z.object({
  userId: z.string().trim().min(1),
  name: z.string().trim().min(1).max(100),
  username: z.string().trim().max(60),
  account_name: z.string().trim().max(120),
});

export const updateProfile = async (data: {
  userId: string;
  name: string;
  username: string;
  account_name: string;
}) => {
  const session = await getSession();
  if (!session) return { error: "Unauthorized" };

  const parsed = updateProfileSchema.safeParse(data);
  if (!parsed.success) {
    return { error: "Invalid profile fields" };
  }

  const { userId, name, username, account_name } = parsed.data;

  if (session.user.id !== userId && session.user.role !== "admin") {
    return { error: "Forbidden" };
  }

  if (session.user.id !== userId && session.user.organization_id) {
    const target = await prismadb.users.findUnique({
      where: { id: userId },
      select: { organization_id: true },
    });
    if (!target || target.organization_id !== session.user.organization_id) {
      return { error: "Forbidden" };
    }
  }

  try {
    const user = await prismadb.users.update({
      data: { name, username, account_name },
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        username: true,
        account_name: true,
        avatar: true,
        role: true,
        userLanguage: true,
        userStatus: true,
      },
    });
    revalidatePath("/[locale]/(routes)/profile", "page");
    return { data: user };
  } catch (error) {
    console.log("[UPDATE_PROFILE]", error);
    return { error: "Failed to update profile" };
  }
};
