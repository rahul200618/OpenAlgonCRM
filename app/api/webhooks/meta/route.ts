/**
 * OPENALGON CRM — Webhook endpoint for Meta Lead Ads
 */
import { NextRequest, NextResponse } from "next/server";
import { prismadb as prisma } from "@/lib/prisma";
import { assignLead } from "@/lib/assignment-engine";
import { findOrCreateLeadWithDuplicateCheck } from "@/lib/webhook-duplicate-check";
import { timingSafeEqualStrings, verifyHmacSha256Signature } from "@/lib/security";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  const verifyToken = process.env.META_WEBHOOK_VERIFY_TOKEN;

  if (
    mode === "subscribe" &&
    verifyToken &&
    challenge &&
    timingSafeEqualStrings(token, verifyToken)
  ) {
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  return NextResponse.json({ error: "Verification failed" }, { status: 403 });
}

export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  const rateLimit = await checkRateLimit(`webhook:meta:${ip}`, {
    limit: 120,
    windowMs: 60 * 1000,
  });
  if (!rateLimit.allowed) {
    return rateLimitResponse(rateLimit);
  }

  const rawBody = await request.text();
  const appSecret = process.env.META_APP_SECRET;
  const signature = request.headers.get("x-hub-signature-256");

  if (appSecret) {
    if (!verifyHmacSha256Signature(rawBody, appSecret, signature, "sha256=")) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 403 });
    }
  } else if (process.env.NODE_ENV === "production") {
    return NextResponse.json(
      { error: "Webhook secret not configured" },
      { status: 503 }
    );
  }

  let body: any;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  const webhookLog = await prisma.webhookLog.create({
    data: {
      source: "meta",
      payload: body,
      status: "received",
    },
  });

  try {
    const entries = Array.isArray(body.entry) ? body.entry : [];
    for (const entry of entries) {
      for (const change of Array.isArray(entry.changes) ? entry.changes : []) {
        if (change.field !== "leadgen") continue;

        const leadData = change.value;
        if (!leadData) continue;

        const source = await prisma.crm_Lead_Sources.upsert({
          where: { name: "Meta Lead Ads" },
          create: { v: 0, name: "Meta Lead Ads" },
          update: {},
        });

        const { lead, isDuplicate } = await findOrCreateLeadWithDuplicateCheck({
          lastName:
            leadData.field_data?.find((f: any) => f.name === "last_name")?.values?.[0] ??
            "Unknown",
          firstName:
            leadData.field_data?.find((f: any) => f.name === "first_name")?.values?.[0] ??
            "",
          email: leadData.field_data?.find((f: any) => f.name === "email")?.values?.[0],
          phone: leadData.field_data?.find((f: any) => f.name === "phone_number")?.values?.[0],
          channel: "meta",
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
      }
    }
  } catch (err) {
    await prisma.webhookLog.update({
      where: { id: webhookLog.id },
      data: { status: "failed", error: String(err).slice(0, 500) },
    });
    console.error("Meta webhook processing error:", err);
  }

  return NextResponse.json({ received: true }, { status: 200 });
}
