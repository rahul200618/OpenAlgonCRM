import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth-server";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { storageClient, R2_BUCKET, R2_PUBLIC_URL } from "@/lib/storage";
import { randomUUID } from "crypto";
import { getSafeExtensionForContentType } from "@/lib/security";
import { checkRateLimit, rateLimitResponse } from "@/lib/rate-limit";

const ALLOWED_FOLDERS = ["avatars", "images", "documents", "uploads"] as const;
type AllowedFolder = (typeof ALLOWED_FOLDERS)[number];

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const rateLimit = await checkRateLimit(`upload:presign:${session.user.id}`, {
    limit: 30,
    windowMs: 60 * 1000,
  });
  if (!rateLimit.allowed) {
    return rateLimitResponse(rateLimit);
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const { filename: rawFilename, contentType, folder: rawFolder = "uploads" } = body;

  const filename = path.basename(String(rawFilename ?? "")).slice(0, 255);
  const folder: AllowedFolder = ALLOWED_FOLDERS.includes(rawFolder as AllowedFolder)
    ? (rawFolder as AllowedFolder)
    : "uploads";

  if (!filename || typeof contentType !== "string" || !contentType) {
    return NextResponse.json(
      { error: "filename and contentType are required" },
      { status: 400 }
    );
  }

  const safeExt = getSafeExtensionForContentType(contentType, filename);
  if (!safeExt) {
    return NextResponse.json({ error: "Content type not allowed" }, { status: 400 });
  }

  const scopeSegment = (session.user.organization_id || session.user.id).replace(
    /[^a-zA-Z0-9_-]/g,
    ""
  );
  const key = `${folder}/${scopeSegment}/${randomUUID()}.${safeExt}`;

  const command = new PutObjectCommand({
    Bucket: R2_BUCKET,
    Key: key,
    ContentType: contentType,
  });

  try {
    const presignedUrl = await getSignedUrl(storageClient, command, { expiresIn: 600 });
    const fileUrl = `${R2_PUBLIC_URL}/${R2_BUCKET}/${key}`;

    return NextResponse.json({ presignedUrl, fileUrl, key });
  } catch (err) {
    console.error("Failed to generate presigned URL:", err);
    return NextResponse.json(
      { error: "Failed to generate upload URL" },
      { status: 500 }
    );
  }
}
