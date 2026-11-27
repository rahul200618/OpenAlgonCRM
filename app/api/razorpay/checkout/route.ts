import { NextResponse } from "next/server";
import { z } from "zod";
import Razorpay from "razorpay";
import {
  requireRole,
  AuthenticationError,
  AuthorizationError,
} from "@/lib/authz";
import { prismadb } from "@/lib/prisma";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

const checkoutSchema = z.object({
  planId: z.string().trim().min(1, "Plan ID is required").max(100),
});

export async function POST(req: Request) {
  try {
    let user;
    try {
      user = await requireRole(["admin", "manager"]);
    } catch (e) {
      if (e instanceof AuthenticationError) {
        return new NextResponse("Unauthorized", { status: 401 });
      }
      if (e instanceof AuthorizationError) {
        return new NextResponse("Forbidden", { status: 403 });
      }
      throw e;
    }

    if (!user.organization_id) {
      return new NextResponse("Unauthorized", { status: 401 });
    }

    const rateLimit = await checkRateLimit(`razorpay:checkout:${user.id}`, {
      limit: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!rateLimit.allowed) {
      return rateLimitResponse(rateLimit);
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = checkoutSchema.safeParse(rawBody);
    if (!parsed.success) {
      return new NextResponse("Plan ID is required", { status: 400 });
    }

    const { planId } = parsed.data;
    const configuredPlans = [
      process.env.NEXT_PUBLIC_RAZORPAY_PRO_PLAN_ID,
      process.env.NEXT_PUBLIC_RAZORPAY_PROMAX_PLAN_ID,
      process.env.RAZORPAY_PRO_PLAN_ID,
      process.env.RAZORPAY_PROMAX_PLAN_ID,
    ].filter((id): id is string => Boolean(id && id.trim()));

    if (configuredPlans.length > 0 && !configuredPlans.includes(planId)) {
      return new NextResponse("Invalid plan ID", { status: 400 });
    }

    const organization = await prismadb.organization.findUnique({
      where: { id: user.organization_id },
      select: { id: true },
    });

    if (!organization) {
      return new NextResponse("Organization not found", { status: 404 });
    }

    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
      console.error("Razorpay keys are missing.");
      return new NextResponse("Payment gateway not configured", { status: 500 });
    }

    const razorpay = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
    });

    const subscription = await razorpay.subscriptions.create({
      plan_id: planId,
      customer_notify: 1,
      total_count: 120,
      notes: {
        organizationId: organization.id,
        userId: user.id,
      },
    });

    return NextResponse.json({
      subscriptionId: subscription.id,
      keyId: process.env.RAZORPAY_KEY_ID,
    });
  } catch (error) {
    console.error("[RAZORPAY_CHECKOUT]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
