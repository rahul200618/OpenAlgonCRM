/**
 * OPENALGON CRM — Webhook endpoint for Google Lead Form Extensions
 */
import { NextRequest, NextResponse } from "next/server";
import { prismadb as prisma } from "@/lib/prisma";
import { assignLead } from "@/lib/assignment-engine";
import { findOrCreateLeadWithDuplicateCheck } from "@/lib/webhook-duplicate-check";
import { timingSafeEqualStrings } from "@/lib/security";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";

export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(`webhook:google:${ip}`, {
    limit: 60,
    windowMs: 60 * 1000,
  });
  if (!rateLimit.allowed) {
    return rateLimitResponse(rateLimit);
  }

  const secret = process.env.GOOGLE_WEBHOOK_SECRET;
  const googleKey = request.headers.get("google-key");

  if (secret) {
    if (!timingSafeEqualStrings(googleKey, secret)) {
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
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  const webhookLog = await prisma.webhookLog.create({
    data: {
      source: "google",
      payload: body,
      status: "received",
    },
  });

  try {
    const userData = Array.isArray(body.user_column_data) ? body.user_column_data : [];
    const getName = (key: string) =>
      String(userData.find((c: any) => c.column_name === key)?.string_value ?? "").slice(
        0,
        500
      );

    const source = await prisma.crm_Lead_Sources.upsert({
      where: { name: "Google Lead Form" },
      create: { v: 0, name: "Google Lead Form" },
      update: {},
    });

    const { lead, isDuplicate } = await findOrCreateLeadWithDuplicateCheck({
      lastName: getName("LAST_NAME") || getName("FULL_NAME") || "Unknown",
      firstName: getName("FIRST_NAME"),
      email: getName("EMAIL"),
      phone: getName("PHONE_NUMBER"),
      channel: "google",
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

    return NextResponse.json({ received: true }, { status: 200 });
  } catch (err) {
    await prisma.webhookLog.update({
      where: { id: webhookLog.id },
      data: { status: "failed", error: String(err).slice(0, 500) },
    });
    console.error("Google webhook processing error:", err);
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }
}
