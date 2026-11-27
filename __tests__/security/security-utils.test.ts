import crypto from "crypto";
import {
  timingSafeEqualStrings,
  verifyHmacSha256Signature,
  escapeHtml,
  sanitizeCsvCell,
  isSafeHttpUrl,
  getSafeExtensionForContentType,
  normalizeEmail,
  validatePasswordStrength,
} from "@/lib/security";

describe("security utilities", () => {
  describe("timingSafeEqualStrings", () => {
    it("returns true for identical strings and false for mismatched or empty values", () => {
      expect(timingSafeEqualStrings("secret-token", "secret-token")).toBe(true);
      expect(timingSafeEqualStrings("secret-token", "secret-toke")).toBe(false);
      expect(timingSafeEqualStrings("secret-token", "other-token")).toBe(false);
      expect(timingSafeEqualStrings("", "")).toBe(false);
      expect(timingSafeEqualStrings(null, "abc")).toBe(false);
      expect(timingSafeEqualStrings("abc", undefined)).toBe(false);
    });
  });

  describe("verifyHmacSha256Signature", () => {
    const secret = "test-webhook-secret";
    const body = JSON.stringify({ event: "leadgen", id: 123 });
    const hex = crypto.createHmac("sha256", secret).update(body, "utf8").digest("hex");

    it("accepts valid prefixed and raw HMAC-SHA256 signatures", () => {
      expect(verifyHmacSha256Signature(body, secret, `sha256=${hex}`, "sha256=")).toBe(true);
      expect(verifyHmacSha256Signature(body, secret, hex, "")).toBe(true);
    });

    it("rejects missing secret, missing signature, or tampered payload", () => {
      expect(verifyHmacSha256Signature(body, secret, null, "sha256=")).toBe(false);
      expect(verifyHmacSha256Signature(body, undefined, `sha256=${hex}`, "sha256=")).toBe(false);
      expect(verifyHmacSha256Signature(`${body} `, secret, `sha256=${hex}`, "sha256=")).toBe(false);
    });
  });

  describe("escapeHtml", () => {
    it("escapes HTML metacharacters", () => {
      expect(escapeHtml(`<script>alert("xss'&")</script>`)).toBe(
        "&lt;script&gt;alert(&quot;xss&#39;&amp;&quot;)&lt;/script&gt;"
      );
    });
  });

  describe("sanitizeCsvCell", () => {
    it("neutralizes formula injection prefixes while keeping numeric values intact", () => {
      expect(sanitizeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
      expect(sanitizeCsvCell("+1+1")).toBe("'+1+1");
      expect(sanitizeCsvCell("-1+1")).toBe("'-1+1");
      expect(sanitizeCsvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
      expect(sanitizeCsvCell("\t=1")).toBe("'\t=1");
      expect(sanitizeCsvCell(-42.5)).toBe("-42.5");
      expect(sanitizeCsvCell("-42.5")).toBe("-42.5");
      expect(sanitizeCsvCell("Acme, Inc.")).toBe('"Acme, Inc."');
    });
  });

  describe("isSafeHttpUrl", () => {
    it("allows https and safe relative paths and blocks dangerous schemes", () => {
      expect(isSafeHttpUrl("https://cdn.example.com/avatar.png")).toBe(true);
      expect(isSafeHttpUrl("/images/avatar.png")).toBe(true);
      expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
      expect(isSafeHttpUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
      expect(isSafeHttpUrl("//evil.example.com/payload.png")).toBe(false);
    });
  });

  describe("getSafeExtensionForContentType", () => {
    it("prevents extension spoofing and derives extension from allowed MIME types", () => {
      expect(getSafeExtensionForContentType("image/jpeg", "payload.html")).toBe("jpg");
      expect(getSafeExtensionForContentType("image/jpeg", "photo.jpeg")).toBe("jpeg");
      expect(getSafeExtensionForContentType("image/png", "avatar.svg")).toBe("png");
      expect(getSafeExtensionForContentType("application/pdf", "invoice.pdf")).toBe("pdf");
      expect(getSafeExtensionForContentType("text/html", "index.html")).toBeNull();
      expect(getSafeExtensionForContentType("image/svg+xml", "xss.svg")).toBeNull();
    });
  });

  describe("normalizeEmail & validatePasswordStrength", () => {
    it("normalizes email and validates password complexity", () => {
      expect(normalizeEmail("  Admin@Example.COM ")).toBe("admin@example.com");
      expect(validatePasswordStrength("short").valid).toBe(false);
      expect(validatePasswordStrength("alllowercase1").valid).toBe(false);
      expect(validatePasswordStrength("NoDigitsHere").valid).toBe(false);
      expect(validatePasswordStrength("Password123").valid).toBe(true);
      expect(validatePasswordStrength("a".repeat(129)).valid).toBe(false);
    });
  });
});
