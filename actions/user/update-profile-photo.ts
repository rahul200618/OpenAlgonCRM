"use server";

import { getSession } from "@/lib/auth-server";
import { prismadb } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { isSafeHttpUrl } from "@/lib/security";

export async function updateProfilePhoto(avatar: string) {
  const session = await getSession();
  if (!session) throw new Error("Unauthorized");

  if (!avatar || typeof avatar !== "string") {
    throw new Error("No avatar provided");
  }

  const trimmed = avatar.trim();
  if (trimmed.length > 2048 || !isSafeHttpUrl(trimmed, { allowRelative: true })) {
    throw new Error("Invalid avatar URL");
  }

  await prismadb.users.update({
    where: { id: session.user.id },
    data: { avatar: trimmed },
  });

  revalidatePath("/[locale]/profile");
}
