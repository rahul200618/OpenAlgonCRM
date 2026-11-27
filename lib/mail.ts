import { Resend } from "resend";
import { escapeHtml } from "@/lib/security";

function getResendClient(): Resend | null {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return null;
  return new Resend(apiKey);
}

const domain = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
const fromEmail = process.env.RESEND_FROM_EMAIL || "onboarding@resend.dev";

export const sendTwoFactorTokenEmail = async (
  email: string,
  token: string
) => {
  const resend = getResendClient();
  if (!resend) {
    if (process.env.NODE_ENV === "development") {
      console.warn("RESEND_API_KEY not found. Skipping 2FA email (dev mode).");
    }
    return;
  }

  await resend.emails.send({
    from: `OpenAlgon CRM <${fromEmail}>`,
    to: email,
    subject: "2FA Code",
    html: `<p>Your 2FA code: ${escapeHtml(token)}</p>`,
  });
};

export const sendPasswordResetEmail = async (
  email: string,
  token: string
) => {
  const resetLink = `${domain}/new-password?token=${encodeURIComponent(token)}`;
  const resend = getResendClient();

  if (!resend) {
    if (process.env.NODE_ENV === "development") {
      console.warn("RESEND_API_KEY not found. Skipping reset email. LOCAL TESTING LINK:", resetLink);
    }
    return;
  }

  await resend.emails.send({
    from: `OpenAlgon CRM <${fromEmail}>`,
    to: email,
    subject: "Reset your password",
    html: `<p>Click <a href="${resetLink}">here</a> to reset password.</p>`,
  });
};

export const sendVerificationEmail = async (
  email: string,
  token: string
) => {
  const confirmLink = `${domain}/en/new-verification?token=${encodeURIComponent(token)}`;
  const resend = getResendClient();

  if (!resend) {
    if (process.env.NODE_ENV === "development") {
      console.warn("RESEND_API_KEY not found. Skipping verification email. LOCAL TESTING LINK:", confirmLink);
    }
    return;
  }

  await resend.emails.send({
    from: `OpenAlgon CRM <${fromEmail}>`,
    to: email,
    subject: "Confirm your email",
    html: `<p>Click <a href="${confirmLink}">here</a> to confirm email.</p>`,
  });
};

export const sendInviteEmail = async (
  email: string,
  token: string,
  orgName: string
) => {
  const inviteLink = `${domain}/invite/${encodeURIComponent(token)}`;
  const safeOrgName = escapeHtml(orgName);
  const resend = getResendClient();

  if (!resend) {
    if (process.env.NODE_ENV === "development") {
      console.warn("RESEND_API_KEY not found. Skipping invite email. LOCAL TESTING LINK:", inviteLink);
    }
    return;
  }

  await resend.emails.send({
    from: `OpenAlgon CRM <${fromEmail}>`,
    to: email,
    subject: `You have been invited to join ${orgName.replace(/[\r\n]/g, " ")}`,
    html: `
      <h2>You&apos;ve been invited!</h2>
      <p>You have been invited to join <strong>${safeOrgName}</strong> on OpenAlgon CRM.</p>
      <p>Click <a href="${inviteLink}">here</a> to accept the invitation and join the team.</p>
    `,
  });
};
