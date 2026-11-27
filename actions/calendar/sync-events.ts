"use server";

import { getSession } from "@/lib/auth-server";
import { prismadb } from "@/lib/prisma";

/**
 * Placeholder action for syncing calendar events from Google/Microsoft.
 * Checks whether the current user has a linked OAuth account before syncing.
 */
export const syncCalendarEvents = async () => {
  const session = await getSession();

  if (!session || !session.user) {
    return { error: "Unauthorized" };
  }

  const oauthConnection = await prismadb.account.findFirst({
    where: { userId: session.user.id },
    select: { id: true, provider: true },
  });

  if (!oauthConnection) {
    return { error: "No calendar connected" };
  }

  return { success: true, events: [] };
};
