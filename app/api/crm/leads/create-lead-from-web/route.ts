import { NextResponse } from "next/server";
import { z } from "zod";
import { prismadb } from "@/lib/prisma";
import { normalizeEmail, timingSafeEqualStrings } from "@/lib/security";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";

const webLeadSchema = z.object({
  firstName: z.string().trim().max(100).optional(),
  lastName: z.string().trim().min(1, "Missing required fields").max(100),
  account: z.string().trim().max(150).optional(),
  job: z.string().trim().max(100).optional(),
  email: z.string().trim().email().max(254).optional(),
  phone: z.string().trim().max(40).optional(),
  lead_source: z.string().trim().max(100).optional(),
});

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const rateLimit = await checkRateLimit(`api:web-lead:${ip}`, {
    limit: 30,
    windowMs: 60 * 1000,
  });
  if (!rateLimit.allowed) {
    return rateLimitResponse(rateLimit);
  }

  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return NextResponse.json(
      { message: "Invalid content-type" },
      { status: 400 }
    );
  }

  const storedToken = process.env.OPENALGON_CRM_TOKEN?.trim();
  if (!storedToken) {
    return NextResponse.json(
      { message: "Remote lead token not configured" },
      { status: 503 }
    );
  }

  const authHeader = req.headers.get("authorization");
  const token = authHeader?.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : authHeader?.trim();

  if (!token || !timingSafeEqualStrings(token, storedToken)) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const rawBody = await req.json().catch(() => null);
  const parsed = webLeadSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { message: "Missing or invalid required fields" },
      { status: 400 }
    );
  }

  const { firstName, lastName, account, job, email, phone } = parsed.data;

  try {
    await prismadb.crm_Leads.create({
      data: {
        v: 1,
        firstName,
        lastName,
        company: account,
        jobTitle: job,
        email: email ? normalizeEmail(email) : undefined,
        phone,
      },
    });

    return NextResponse.json({ message: "New lead created successfully" });
  } catch (error) {
    console.error("[CREATE_LEAD_FROM_WEB]", error);
    return NextResponse.json(
      { message: "Error creating new lead" },
      { status: 500 }
    );
  }
}
