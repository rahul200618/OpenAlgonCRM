import { NextResponse } from "next/server";
import { z } from "zod";
import { prismadb as prisma } from "@/lib/prisma";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";

const verifyEmailSchema = z.object({
  token: z.string().trim().min(16, "Invalid token").max(256),
});

export async function POST(req: Request) {
  try {
    const ip = getClientIp(req);
    const rateLimit = await checkRateLimit(`auth:verify:${ip}`, {
      limit: 15,
      windowMs: 15 * 60 * 1000,
    });
    if (!rateLimit.allowed) {
      return rateLimitResponse(rateLimit);
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = verifyEmailSchema.safeParse(rawBody);
    if (!parsed.success) {
      return new NextResponse("Missing or invalid token", { status: 400 });
    }

    const { token } = parsed.data;
    const existingToken = await prisma.verificationToken.findUnique({
      where: { token },
    });

    if (!existingToken) {
      return new NextResponse("Token does not exist!", { status: 400 });
    }

    if (new Date(existingToken.expires) < new Date()) {
      await prisma.verificationToken.deleteMany({
        where: { identifier: existingToken.identifier, token: existingToken.token },
      });
      return new NextResponse("Token has expired!", { status: 400 });
    }

    const existingUser = await prisma.users.findUnique({
      where: { email: existingToken.identifier },
      select: { id: true },
    });

    if (!existingUser) {
      return new NextResponse("Email does not exist!", { status: 400 });
    }

    const verified = await prisma.$transaction(async (tx) => {
      const deleted = await tx.verificationToken.deleteMany({
        where: {
          identifier: existingToken.identifier,
          token: existingToken.token,
        },
      });
      if (deleted.count !== 1) return false;

      await tx.users.update({
        where: { id: existingUser.id },
        data: {
          emailVerified: true,
          userStatus: "ACTIVE",
          email: existingToken.identifier,
        },
      });
      return true;
    });

    if (!verified) {
      return new NextResponse("Invalid or expired token", { status: 400 });
    }

    return NextResponse.json({ success: "Email verified successfully!" });
  } catch (error) {
    console.error("[VERIFY_EMAIL_ERROR]", error);
    return new NextResponse("Internal Error", { status: 500 });
  }
}
