/**
 * OPENALGON CRM — Webhook endpoint for Website Forms
 */
import { NextRequest, NextResponse } from "next/server";
import { prismadb as prisma } from "@/lib/prisma";
import { assignLead } from "@/lib/assignment-engine";
import { findOrCreateLeadWithDuplicateCheck } from "@/lib/webhook-duplicate-check";
import { timingSafeEqualStrings } from "@/lib/security";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";

export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(`webhook:website:${ip}`, {
    limit: 60,
    windowMs: 60 * 1000,
  });
  if (!rateLimit.allowed) {
    return rateLimitResponse(rateLimit);
  }

  const secret = process.env.WEBSITE_WEBHOOK_SECRET;
  if (secret) {
    const auth = request.headers.get("authorization");
    if (!timingSafeEqualStrings(auth, `Bearer ${secret}`)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  } else if (process.env.NODE_ENV === "production") {
    return NextResponse.json(
      { error: "Webhook secret not configured" },
      { status: 503 }
    );
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  const webhookLog = await prisma.webhookLog.create({
    data: {
      source: "website",
      payload: body,
      status: "received",
    },
  });

  try {
    const get = (...keys: string[]) => {
      for (const k of keys) {
        if (body[k]) return String(body[k]).slice(0, 1000);
      }
      return undefined;
    };

    const firstName = get("first_name", "firstName", "fname");
    const lastName = get("last_name", "lastName", "lname", "name") ?? "Unknown";
    const email = get("email", "email_address");
    const phone = get("phone", "phone_number", "mobile", "tel");
    const company = get("company", "company_name", "organization");
    const message = get("message", "description", "notes", "comment");

    const source = await prisma.crm_Lead_Sources.upsert({
      where: { name: "Website Form" },
      create: { v: 0, name: "Website Form" },
      update: {},
    });

    const { lead, isDuplicate } = await findOrCreateLeadWithDuplicateCheck({
      lastName,
      firstName,
      email,
      phone,
      company,
      description: message,
      channel: "website",
      lead_source_id: source.id,
    });

    if (!isDuplicate) {
      try {
        await assignLead(lead.id, "round_robin");
      } catch (assignErr) {
        console.warn("Lead created but assignment failed:", assignErr);
      }
    }

    await prisma.webhookLog.update({
      where: { id: webhookLog.id },
      data: { status: "processed", leadId: lead.id },
    });

    return NextResponse.json(
      { received: true, leadId: lead.id },
      { status: 201 }
    );
  } catch (err) {
    await prisma.webhookLog.update({
      where: { id: webhookLog.id },
      data: { status: "failed", error: String(err).slice(0, 500) },
    });
    console.error("Website webhook processing error:", err);
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }
}
