"use server";

import crypto from "crypto";
import { z } from "zod";
import { getSession } from "@/lib/auth-server";
import { prismadb } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { requireRole, AuthenticationError, AuthorizationError } from "@/lib/authz";
import { normalizeEmail } from "@/lib/security";

const emailSchema = z.string().trim().email().max(254);

export const createInvite = async (email?: string) => {
  try {
    await requireRole(["admin", "manager"]);
  } catch (e) {
    if (e instanceof AuthenticationError) return { error: "Unauthorized" };
    if (e instanceof AuthorizationError) return { error: "Forbidden" };
    throw e;
  }

  try {
    const session = await getSession();

    if (!session?.user || !session.user.organization_id) {
      return { error: "Unauthorized" };
    }

    let normalizedEmail: string | null = null;
    if (email && email.trim().length > 0) {
      const parsed = emailSchema.safeParse(email);
      if (!parsed.success) {
        return { error: "Invalid email address" };
      }
      normalizedEmail = normalizeEmail(parsed.data);
    }

    const org = await prismadb.organization.findUnique({
      where: { id: session.user.organization_id },
      select: {
        id: true,
        plan: true,
        _count: { select: { users: true } },
      },
    });

    if (!org) {
      return { error: "Organization not found" };
    }

    // Check pricing tier seat limits
    const maxSeats = org.plan === "enterprise" ? 9999 : org.plan === "pro" ? 5 : 1;
    const activeSeats = org._count.users;

    if (activeSeats >= maxSeats) {
      return {
        error: `Your current plan (${org.plan}) is limited to ${maxSeats} user(s). Please upgrade to invite more.`,
      };
    }

    // Generate secure token
    const token = crypto.randomBytes(32).toString("hex");

    // Invite expires in 7 days
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    await prismadb.organizationInvite.create({
      data: {
        organizationId: session.user.organization_id,
        token,
        email: normalizedEmail,
        expiresAt,
      },
    });

    revalidatePath("/organization/settings");

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const inviteLink = `${appUrl}/invite/${token}`;

    return { success: true, inviteLink };
  } catch (error) {
    console.error("[CREATE_INVITE_ERROR]", error);
    return { error: "Failed to create invitation" };
  }
};
