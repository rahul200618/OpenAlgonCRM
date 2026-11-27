"use server";

import { z } from "zod";
import { prismadb as prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { revalidatePath } from "next/cache";

const createFollowupSchema = z.object({
  leadId: z.string().trim().min(1),
  date: z.coerce.date(),
  note: z.string().trim().max(2000).optional(),
});

export async function getFollowups() {
  const user = await requireUser();
  const isAdminUser = user.role === "admin" || user.role === "superAdmin";

  const followups = await prisma.followup.findMany({
    where: {
      ...(isAdminUser
        ? user.organization_id
          ? { lead: { organization_id: user.organization_id } }
          : {}
        : { assignedUser: user.id }),
    },
    include: {
      lead: {
        select: {
          firstName: true,
          lastName: true,
          company: true,
          email: true,
          phone: true,
        },
      },
    },
    orderBy: {
      followupDate: "asc",
    },
  });

  return followups;
}

export async function createFollowup(
  leadId: string,
  date: Date,
  note?: string
) {
  const user = await requireUser();

  const parsed = createFollowupSchema.safeParse({ leadId, date, note });
  if (!parsed.success) {
    return { success: false, error: "Invalid followup details" };
  }

  try {
    const lead = await prisma.crm_Leads.findUnique({
      where: { id: parsed.data.leadId },
      select: { id: true, organization_id: true, assigned_to: true },
    });

    if (!lead) {
      return { success: false, error: "Lead not found" };
    }

    if (
      user.organization_id &&
      lead.organization_id &&
      lead.organization_id !== user.organization_id
    ) {
      return { success: false, error: "Forbidden" };
    }

    const isAdminUser = user.role === "admin" || user.role === "superAdmin";
    if (!isAdminUser && lead.assigned_to && lead.assigned_to !== user.id) {
      return { success: false, error: "Forbidden" };
    }

    const followup = await prisma.followup.create({
      data: {
        leadId: parsed.data.leadId,
        assignedUser: user.id,
        followupDate: parsed.data.date,
        note: parsed.data.note,
        status: "pending",
      },
    });

    revalidatePath("/followups");
    revalidatePath(`/crm/leads/${parsed.data.leadId}`);
    return { success: true, followup };
  } catch (err: any) {
    console.error("Failed to create followup:", err);
    return { success: false, error: "Failed to create followup" };
  }
}

export async function completeFollowup(id: string) {
  const user = await requireUser();

  if (!id || typeof id !== "string") {
    return { success: false, error: "Invalid followup ID" };
  }

  try {
    const existing = await prisma.followup.findUnique({
      where: { id },
      select: {
        id: true,
        assignedUser: true,
        leadId: true,
        lead: { select: { organization_id: true } },
      },
    });

    if (!existing) {
      return { success: false, error: "Followup not found" };
    }

    const isAdminUser = user.role === "admin" || user.role === "superAdmin";
    const sameOrg =
      !user.organization_id ||
      !existing.lead?.organization_id ||
      existing.lead.organization_id === user.organization_id;

    if (!sameOrg || (!isAdminUser && existing.assignedUser !== user.id)) {
      return { success: false, error: "Forbidden" };
    }

    const followup = await prisma.followup.update({
      where: { id },
      data: {
        status: "completed",
      },
    });

    revalidatePath("/followups");
    revalidatePath(`/crm/leads/${followup.leadId}`);
    return { success: true, followup };
  } catch (err: any) {
    console.error("Failed to complete followup:", err);
    return { success: false, error: "Failed to complete followup" };
  }
}
