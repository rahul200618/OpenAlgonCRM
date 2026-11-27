import { NextResponse } from "next/server";
import { z } from "zod";
import { prismadb as prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { validatePasswordStrength } from "@/lib/security";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";

const resetPasswordSchema = z.object({
  token: z.string().trim().min(16, "Invalid token").max(256),
  password: z.string().min(8).max(128),
});

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const rateLimit = await checkRateLimit(`auth:reset:${ip}`, {
      limit: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!rateLimit.allowed) {
      return rateLimitResponse(rateLimit);
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = resetPasswordSchema.safeParse(rawBody);
    if (!parsed.success) {
      return new NextResponse("Missing or invalid fields", { status: 400 });
    }

    const { token, password } = parsed.data;
    const passwordCheck = validatePasswordStrength(password);
    if (!passwordCheck.valid) {
      return new NextResponse(passwordCheck.error ?? "Weak password", { status: 400 });
    }

    const existingToken = await prisma.verificationToken.findUnique({
      where: { token },
    });

    if (!existingToken) {
      return new NextResponse("Invalid or expired token", { status: 400 });
    }

    if (new Date(existingToken.expires) < new Date()) {
      await prisma.verificationToken.deleteMany({
        where: { identifier: existingToken.identifier, token: existingToken.token },
      });
      return new NextResponse("Token has expired", { status: 400 });
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const consumed = await prisma.$transaction(async (tx) => {
      const deleted = await tx.verificationToken.deleteMany({
        where: {
          identifier: existingToken.identifier,
          token: existingToken.token,
        },
      });
      if (deleted.count !== 1) return false;

      await tx.users.update({
        where: { email: existingToken.identifier },
        data: { password: hashedPassword },
      });
      return true;
    });

    if (!consumed) {
      return new NextResponse("Invalid or expired token", { status: 400 });
    }

    return NextResponse.json({ message: "Password reset successfully" });
  } catch (error) {
    console.error("[RESET_PASSWORD_ERROR]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
