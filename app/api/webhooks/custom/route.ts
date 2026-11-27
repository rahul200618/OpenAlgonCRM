/**
 * OPENALGON CRM — Custom/Flexible Webhook Endpoint
 */
import { NextRequest, NextResponse } from "next/server";
import { prismadb as prisma } from "@/lib/prisma";
import { assignLead } from "@/lib/assignment-engine";
import { findOrCreateLeadWithDuplicateCheck } from "@/lib/webhook-duplicate-check";
import { timingSafeEqualStrings } from "@/lib/security";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";

export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(`webhook:custom:${ip}`, {
    limit: 60,
    windowMs: 60 * 1000,
  });
  if (!rateLimit.allowed) {
    return rateLimitResponse(rateLimit);
  }

  const secret = process.env.CUSTOM_WEBHOOK_SECRET;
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
      source: "custom",
      payload: body,
      status: "received",
    },
  });

  try {
    let fieldMap: Record<string, string> = {
      name: "name",
      first_name: "first_name",
      last_name: "last_name",
      email: "email",
      phone: "phone",
      company: "company",
      message: "message",
    };

    if (process.env.CUSTOM_FIELD_MAP) {
      try {
        fieldMap = { ...fieldMap, ...JSON.parse(process.env.CUSTOM_FIELD_MAP) };
      } catch {
        console.warn("Invalid CUSTOM_FIELD_MAP JSON, using defaults");
      }
    }

    const get = (key: string) => {
      const mapped = fieldMap[key];
      return body[mapped] ? String(body[mapped]).slice(0, 1000) : undefined;
    };

    const fullName = get("name") ?? "";
    const nameParts = fullName.split(" ");
    const firstName = get("first_name") ?? (nameParts.length > 1 ? nameParts[0] : "");
    const lastName =
      (get("last_name") ??
        (nameParts.length > 1 ? nameParts.slice(1).join(" ") : fullName)) ||
      "Unknown";

    const source = await prisma.crm_Lead_Sources.upsert({
      where: { name: "Custom Webhook" },
      create: { v: 0, name: "Custom Webhook" },
      update: {},
    });

    const { lead, isDuplicate } = await findOrCreateLeadWithDuplicateCheck({
      lastName,
      firstName,
      email: get("email"),
      phone: get("phone"),
      company: get("company"),
      description: get("message"),
      channel: "api",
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
    console.error("Custom webhook processing error:", err);
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }
}
