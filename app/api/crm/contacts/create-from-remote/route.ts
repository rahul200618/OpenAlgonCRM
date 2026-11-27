import { NextResponse } from "next/server";
import { z } from "zod";
import { prismadb } from "@/lib/prisma";
import { normalizeEmail, timingSafeEqualStrings } from "@/lib/security";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";

const remoteContactSchema = z.object({
  name: z.string().trim().min(1).max(100),
  surname: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().min(1).max(40),
  company: z.string().trim().min(1).max(150),
  message: z.string().trim().min(1).max(2000),
  tag: z.string().trim().min(1).max(60),
});

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const rateLimit = await checkRateLimit(`api:remote-contact:${ip}`, {
    limit: 30,
    windowMs: 60 * 1000,
  });
  if (!rateLimit.allowed) {
    return rateLimitResponse(rateLimit);
  }

  const storedApiKey = process.env.OPENALGON_CRM_TOKEN?.trim();
  if (!storedApiKey) {
    return NextResponse.json(
      { error: "Remote API token not configured" },
      { status: 503 }
    );
  }

  const authHeader = req.headers.get("authorization");
  const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const apiKey =
    req.headers.get("x-api-key")?.trim() ||
    bearer ||
    req.headers.get("openalgon-crm-token")?.trim() ||
    req.headers.get("OPENALGON CRM_TOKEN")?.trim();

  if (!apiKey) {
    return NextResponse.json({ error: "API key is missing" }, { status: 401 });
  }

  if (!timingSafeEqualStrings(apiKey, storedApiKey)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  const rawBody = await req.json().catch(() => null);
  const parsed = remoteContactSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Missing or invalid required fields" },
      { status: 400 }
    );
  }

  const { name, surname, phone, company, message, tag } = parsed.data;
  const email = normalizeEmail(parsed.data.email);

  try {
    await prismadb.crm_Contacts.create({
      data: {
        first_name: name,
        last_name: surname,
        email,
        mobile_phone: phone,
        tags: [tag],
        notes: [`Account: ${company}`, `Message: ${message}`],
      },
    });
    return NextResponse.json({ message: "Contact created" });
  } catch (error) {
    console.error("[CREATE_CONTACT_FROM_REMOTE]", error);
    return NextResponse.json(
      { error: "Error creating contact" },
      { status: 500 }
    );
  }
}
