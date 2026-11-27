import { NextResponse } from "next/server";
import { z } from "zod";
import { prismadb as prisma } from "@/lib/prisma";
import crypto from "crypto";
import { Resend } from "resend";
import { normalizeEmail } from "@/lib/security";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";

const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Valid email is required").max(254),
});

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const ipLimit = await checkRateLimit(`auth:forgot:ip:${ip}`, {
      limit: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!ipLimit.allowed) {
      return rateLimitResponse(ipLimit);
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = forgotPasswordSchema.safeParse(rawBody);
    if (!parsed.success) {
      return new NextResponse("Valid email is required", { status: 400 });
    }

    const email = normalizeEmail(parsed.data.email);
    const emailLimit = await checkRateLimit(`auth:forgot:email:${email}`, {
      limit: 5,
      windowMs: 15 * 60 * 1000,
    });
    if (!emailLimit.allowed) {
      return rateLimitResponse(emailLimit);
    }

    const user = await prisma.users.findUnique({
      where: { email },
      select: { id: true, userStatus: true, banned: true },
    });

    if (!user || user.userStatus === "INACTIVE" || user.banned) {
      // Always return 200 to prevent account enumeration
      return NextResponse.json({ message: "Reset email sent" });
    }

    const token = crypto.randomBytes(32).toString("hex");
    const expires = new Date(Date.now() + 3600 * 1000); // 1 hour from now

    await prisma.$transaction([
      prisma.verificationToken.deleteMany({
        where: { identifier: email },
      }),
      prisma.verificationToken.create({
        data: {
          identifier: email,
          token,
          expires,
        },
      }),
    ]);

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
    const resetUrl = `${appUrl}/en/reset-password?token=${encodeURIComponent(token)}`;

    const fromEmail = process.env.RESEND_FROM_EMAIL?.includes("@gmail.com")
      ? "onboarding@resend.dev"
      : process.env.RESEND_FROM_EMAIL || "onboarding@resend.dev";

    if (process.env.NODE_ENV === "development") {
      console.log(`[DEV] Password reset link generated for ${email}: ${resetUrl}`);
    }

    if (process.env.RESEND_API_KEY) {
      try {
        const resend = new Resend(process.env.RESEND_API_KEY);
        await resend.emails.send({
          from: `OpenAlgon CRM <${fromEmail}>`,
          to: email,
          subject: "Reset your password",
          html: `
            <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
              <h2>Password Reset Request</h2>
              <p>We received a request to reset your password. If you didn't make this request, you can safely ignore this email.</p>
              <p>Click the button below to set a new password:</p>
              <a href="${resetUrl}" style="display: inline-block; padding: 12px 24px; background-color: #000; color: #fff; text-decoration: none; border-radius: 6px; margin-top: 20px;">Reset Password</a>
              <p style="margin-top: 30px; font-size: 12px; color: #666;">This link will expire in 1 hour.</p>
            </div>
          `,
        });
      } catch (emailError) {
        console.warn("[FORGOT_PASSWORD_EMAIL_WARNING] Could not send email via Resend.", emailError);
      }
    }

    return NextResponse.json({ message: "Reset email sent" });
  } catch (error) {
    console.error("[FORGOT_PASSWORD_ERROR]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
