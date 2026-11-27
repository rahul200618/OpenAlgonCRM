"use server";

import { cookies } from "next/headers";
import { prismadb as prisma } from "@/lib/prisma";

function isDevBypassEnabled(): boolean {
  return (
    process.env.NODE_ENV === "development" &&
    process.env.ENABLE_DEV_BYPASS === "true"
  );
}

/**
 * Retrieves developer bypass users ONLY when explicitly enabled in local development.
 * Always returns empty list in production or when ENABLE_DEV_BYPASS !== "true".
 */
export async function getBypassUsers() {
  if (!isDevBypassEnabled()) {
    return [];
  }

  try {
    return await prisma.users.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
      },
      orderBy: {
        created_on: "desc",
      },
      take: 25,
    });
  } catch {
    return [];
  }
}

/**
 * Sets the developer bypass cookie ONLY when explicitly enabled in local development.
 */
export async function loginBypass(userId: string) {
  if (!isDevBypassEnabled()) {
    throw new Error("Bypass login is disabled.");
  }

  if (!userId || typeof userId !== "string") {
    return { success: false, error: "Invalid user ID." };
  }

  try {
    const user = await prisma.users.findUnique({
      where: { id: userId },
      select: { id: true },
    });

    if (!user) {
      throw new Error("Selected user does not exist in the database.");
    }

    const cookieStore = await cookies();
    cookieStore.set("dev_bypass_user_id", userId, {
      path: "/",
      httpOnly: true,
      maxAge: 60 * 60 * 24 * 7,
      sameSite: "lax",
      secure: false,
    });

    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message || "Failed to log in via bypass." };
  }
}
