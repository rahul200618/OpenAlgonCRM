import crypto from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prismadb as prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { sendVerificationEmail } from "@/lib/mail";
import { normalizeEmail, validatePasswordStrength } from "@/lib/security";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";

const registerSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  email: z.string().trim().email("Valid email is required").max(254),
  password: z.string().min(8).max(128),
  companyName: z.string().trim().min(1, "Company name is required").max(120),
  industry: z.string().trim().min(1, "Industry is required").max(80),
  companySize: z.string().trim().min(1, "Company size is required").max(40),
  phone: z.string().trim().max(30).optional().nullable(),
});

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const rateLimit = await checkRateLimit(`auth:register:${ip}`, {
      limit: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!rateLimit.allowed) {
      return rateLimitResponse(rateLimit);
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = registerSchema.safeParse(rawBody);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message ?? "Invalid registration details";
      return new NextResponse(firstIssue, { status: 400 });
    }

    const { name, password, companyName, industry, companySize, phone } = parsed.data;
    const email = normalizeEmail(parsed.data.email);

    const passwordCheck = validatePasswordStrength(password);
    if (!passwordCheck.valid) {
      return new NextResponse(passwordCheck.error ?? "Weak password", { status: 400 });
    }

    const existingUser = await prisma.users.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existingUser) {
      return new NextResponse("Email already exists", { status: 400 });
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    const token = crypto.randomBytes(32).toString("hex");
    const expires = new Date(Date.now() + 3600 * 1000); // 1 hour

    await prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          name: companyName,
          industry,
          companySize,
          plan: "free",
          status: "active",
        },
      });

      await tx.users.create({
        data: {
          name,
          email,
          password: hashedPassword,
          phone: phone || null,
          userStatus: "ACTIVE",
          role: "admin",
          organization_id: organization.id,
        },
      });

      await tx.verificationToken.create({
        data: {
          identifier: email,
          token,
          expires,
        },
      });
    });

    try {
      await sendVerificationEmail(email, token);
    } catch (emailErr) {
      console.warn("[REGISTER_VERIFICATION_EMAIL_FAILED]", emailErr);
    }

    return NextResponse.json({ message: "User and Organization created successfully" });
  } catch (error) {
    console.error("[REGISTER_ERROR]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
