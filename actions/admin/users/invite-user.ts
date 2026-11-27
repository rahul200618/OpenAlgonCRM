"use server";
import { z } from "zod";
import { prismadb } from "@/lib/prisma";
import InviteUserEmail from "@/emails/InviteUser";
import resendHelper from "@/lib/resend";
import { revalidatePath } from "next/cache";
import { Language } from "@prisma/client";
import {
  requireRole,
  AuthenticationError,
  AuthorizationError,
} from "@/lib/authz";
import { normalizeEmail } from "@/lib/security";

const inviteSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(254),
  language: z.enum(["cz", "en", "de", "uk"]),
});

export const inviteUser = async (data: {
  name: string;
  email: string;
  language: string;
}) => {
  let actor;
  try {
    actor = await requireRole(["admin"]);
  } catch (e) {
    if (e instanceof AuthenticationError) return { error: "Unauthorized" };
    if (e instanceof AuthorizationError) return { error: "Forbidden" };
    throw e;
  }

  const parsed = inviteSchema.safeParse(data);
  if (!parsed.success) {
    return { error: "Valid Name, Email, and Language are required!" };
  }

  const inviter = await prismadb.users.findUnique({
    where: { id: actor.id },
    select: { name: true },
  });

  const { name, language } = parsed.data;
  const email = normalizeEmail(parsed.data.email);

  let resend;
  try {
    resend = await resendHelper();
  } catch (error: any) {
    return { error: error?.message || "Resend API key is not configured" };
  }

  const checkexisting = await prismadb.users.findFirst({
    where: { email },
    select: { id: true },
  });

  if (checkexisting) {
    return { error: "User already exists!" };
  }

  try {
    const user = await prismadb.users.create({
      data: {
        name,
        email,
        userStatus: "ACTIVE",
        userLanguage: language as Language,
        role: "user",
        ...(actor.organization_id ? { organization_id: actor.organization_id } : {}),
      },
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

    if (!user) {
      return { error: "User not created" };
    }

    await resend.emails.send({
      from: `${process.env.NEXT_PUBLIC_APP_NAME || "OpenAlgon CRM"} <${
        process.env.EMAIL_FROM || process.env.RESEND_FROM_EMAIL || "onboarding@resend.dev"
      }>`,
      to: user.email,
      subject: `You have been invited to ${process.env.NEXT_PUBLIC_APP_NAME || "OpenAlgon CRM"}`,
      react: InviteUserEmail({
        invitedByUsername: inviter?.name || "admin",
        username: user.name!,
        userLanguage: language,
      }),
    });

    revalidatePath("/[locale]/(routes)/admin", "page");
    return { data: user };
  } catch (error) {
    console.log("[INVITE_USER]", error);
    return { error: "Failed to invite user" };
  }
};
