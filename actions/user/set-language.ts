"use server";

import { z } from "zod";
import { getSession } from "@/lib/auth-server";
import { prismadb } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { Language } from "@prisma/client";

const setLanguageSchema = z.object({
  userId: z.string().trim().min(1),
  language: z.enum(["cz", "en", "de", "uk"]),
});

export const setLanguage = async (data: {
  userId: string;
  language: string;
}) => {
  const session = await getSession();
  if (!session) return { error: "Unauthorized" };

  const parsed = setLanguageSchema.safeParse(data);
  if (!parsed.success) {
    return { error: "Invalid language or userId" };
  }

  const { userId, language } = parsed.data;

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
    await prismadb.users.update({
      data: { userLanguage: language as Language },
      where: { id: userId },
    });
    revalidatePath("/[locale]/(routes)/profile", "page");
    return { language };
  } catch (error) {
    console.log("[SET_LANGUAGE]", error);
    return { error: "Failed to set language" };
  }
};
