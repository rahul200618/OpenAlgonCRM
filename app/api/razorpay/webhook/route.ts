import { NextResponse } from "next/server";
import { prismadb } from "@/lib/prisma";
import { verifyHmacSha256Signature } from "@/lib/security";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const rateLimit = await checkRateLimit(`webhook:razorpay:${ip}`, {
      limit: 60,
      windowMs: 60 * 1000,
    });
    if (!rateLimit.allowed) {
      return rateLimitResponse(rateLimit);
    }

    const body = await req.text();
    const signature = req.headers.get("x-razorpay-signature");

    if (!signature) {
      return new NextResponse("Missing signature", { status: 400 });
    }

    if (!process.env.RAZORPAY_WEBHOOK_SECRET) {
      console.error("Missing RAZORPAY_WEBHOOK_SECRET");
      return new NextResponse("Webhook secret not configured", { status: 500 });
    }

    if (
      !verifyHmacSha256Signature(
        body,
        process.env.RAZORPAY_WEBHOOK_SECRET,
        signature,
        ""
      )
    ) {
      return new NextResponse("Invalid signature", { status: 400 });
    }

    let event: any;
    try {
      event = JSON.parse(body);
    } catch {
      return new NextResponse("Invalid JSON", { status: 400 });
    }

    if (
      event.event === "subscription.charged" ||
      event.event === "subscription.activated"
    ) {
      const subscription = event.payload?.subscription?.entity;
      const organizationId = subscription?.notes?.organizationId;
      if (!organizationId || typeof organizationId !== "string") {
        return new NextResponse("Missing organization ID in notes", { status: 400 });
      }

      await prismadb.organization.update({
        where: { id: organizationId },
        data: {
          razorpaySubscriptionId: subscription.id,
          razorpayCustomerId: subscription.customer_id,
          razorpayPlanId: subscription.plan_id,
          razorpayCurrentPeriodEnd: new Date(subscription.current_end * 1000),
          status: "active",
        },
      });
    }

    if (
      event.event === "subscription.cancelled" ||
      event.event === "subscription.halted"
    ) {
      const subscription = event.payload?.subscription?.entity;
      const organizationId = subscription?.notes?.organizationId;
      if (organizationId && typeof organizationId === "string") {
        await prismadb.organization.update({
          where: { id: organizationId },
          data: {
            status: "inactive",
            razorpayCurrentPeriodEnd: new Date(subscription.current_end * 1000),
          },
        });
      }
    }

    return new NextResponse(null, { status: 200 });
  } catch (error) {
    console.error("[RAZORPAY_WEBHOOK]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
