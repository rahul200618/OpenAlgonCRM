/**
 * OPENALGON CRM — Webhook endpoint for WhatsApp Business API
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

  const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;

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
  const rateLimit = await checkRateLimit(`webhook:whatsapp:${ip}`, {
    limit: 120,
    windowMs: 60 * 1000,
  });
  if (!rateLimit.allowed) {
    return rateLimitResponse(rateLimit);
  }

  const rawBody = await request.text();
  const appSecret = process.env.WHATSAPP_APP_SECRET;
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
      source: "whatsapp",
      payload: body,
      status: "received",
    },
  });

  try {
    const entries = Array.isArray(body.entry) ? body.entry : [];
    for (const entry of entries) {
      for (const change of Array.isArray(entry.changes) ? entry.changes : []) {
        if (change.field !== "messages") continue;

        const value = change.value;
        const contact = value?.contacts?.[0];
        const message = value?.messages?.[0];

        if (!contact || !message) continue;

        const fullName = String(contact.profile?.name ?? "Unknown WhatsApp Contact");
        const nameParts = fullName.split(" ");
        const firstName = nameParts.length > 1 ? nameParts[0] : "";
        const lastName =
          nameParts.length > 1 ? nameParts.slice(1).join(" ") : fullName;
        const waId = String(contact.wa_id ?? message.from ?? "");
        const messageBody = String(message.text?.body ?? "");

        const source = await prisma.crm_Lead_Sources.upsert({
          where: { name: "WhatsApp" },
          create: { v: 0, name: "WhatsApp" },
          update: {},
        });

        const { lead, isDuplicate } = await findOrCreateLeadWithDuplicateCheck({
          lastName,
          firstName,
          phone: waId ? `+${waId}` : undefined,
          whatsapp_number: waId || undefined,
          description: messageBody || "Initiated contact via WhatsApp",
          channel: "whatsapp",
          lead_source_id: source.id,
        });

        if (!isDuplicate) {
          try {
            await assignLead(lead.id, "round_robin");
          } catch (assignErr) {
            console.warn("WhatsApp lead created but assignment failed:", assignErr);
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
    console.error("WhatsApp webhook processing error:", err);
  }

  return NextResponse.json({ received: true }, { status: 200 });
}
