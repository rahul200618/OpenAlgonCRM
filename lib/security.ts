import crypto from "crypto";

/**
 * Constant-time string comparison using SHA-256 digests so lengths never leak
 * and timingSafeEqual never throws on mismatched lengths.
 */
export function timingSafeEqualStrings(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  if (typeof a !== "string" || typeof b !== "string" || a.length === 0 || b.length === 0) {
    return false;
  }

  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Verifies an HMAC-SHA256 signature against a raw request payload in constant time.
 */
export function verifyHmacSha256Signature(
  rawBody: string,
  secret: string | undefined,
  providedSignature: string | null | undefined,
  prefix = "sha256="
): boolean {
  if (!secret || !providedSignature) {
    return false;
  }
  const digest = crypto
    .createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");
  const expected = prefix ? `${prefix}${digest}` : digest;
  return timingSafeEqualStrings(providedSignature.trim(), expected);
}

const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/**
 * Escapes HTML special characters to prevent HTML/XSS injection in email bodies.
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

const FORMULA_INJECTION_PREFIX = /^[=+\-@\t\r]/;
const NUMERIC_STRING = /^-?\d+(?:\.\d+)?$/;

/**
 * Escapes CSV fields and neutralizes spreadsheet formula injection (=, +, -, @, \t, \r).
 */
export function sanitizeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return "";
  }

  let str = String(value);

  // Prefix potentially dangerous formula-triggering strings (excluding plain numeric strings)
  if (
    typeof value === "string" &&
    FORMULA_INJECTION_PREFIX.test(str) &&
    !NUMERIC_STRING.test(str.trim())
  ) {
    str = `'${str}`;
  }

  if (
    str.includes(",") ||
    str.includes('"') ||
    str.includes("\n") ||
    str.includes("\r")
  ) {
    return `"${str.replace(/"/g, '""')}"`;
  }

  return str;
}

/**
 * Validates that a URL is safe for navigation or media rendering (blocks javascript:, data:, etc.).
 */
export function isSafeHttpUrl(
  rawUrl: string,
  options: { allowRelative?: boolean; allowHttpInDev?: boolean } = {}
): boolean {
  const { allowRelative = true, allowHttpInDev = false } = options;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;

  if (allowRelative && trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return true;
    if (
      parsed.protocol === "http:" &&
      (allowHttpInDev || process.env.NODE_ENV !== "production")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

const CONTENT_TYPE_EXTENSIONS: Record<string, readonly string[]> = {
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/gif": ["gif"],
  "image/webp": ["webp"],
  "application/pdf": ["pdf"],
  "application/msword": ["doc"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"],
  "text/plain": ["txt"],
};

/**
 * Returns a strictly whitelisted file extension matching the validated MIME type,
 * preventing extension spoofing (e.g., uploading .html or .svg as image/jpeg).
 */
export function getSafeExtensionForContentType(
  contentType: string,
  originalFilename?: string
): string | null {
  const allowedExts = CONTENT_TYPE_EXTENSIONS[contentType];
  if (!allowedExts) return null;

  if (originalFilename) {
    const base = originalFilename.split(/[\\/]/).pop() ?? "";
    const parts = base.split(".");
    if (parts.length > 1) {
      const candidate = parts.pop()?.trim().toLowerCase();
      if (candidate && allowedExts.includes(candidate)) {
        return candidate;
      }
    }
  }

  return allowedExts[0];
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validatePasswordStrength(password: string): {
  valid: boolean;
  error?: string;
} {
  if (password.length < 8) {
    return { valid: false, error: "Password must be at least 8 characters long" };
  }
  if (password.length > 128) {
    return { valid: false, error: "Password must be at most 128 characters long" };
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
    return {
      valid: false,
      error: "Password must include uppercase, lowercase, and numeric characters",
    };
  }
  return { valid: true };
}
