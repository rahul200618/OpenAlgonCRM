"use server";

import { z } from "zod";
import { getUser } from "@/lib/auth-server";
import resendHelper from "@/lib/resend";
import { checkRateLimit } from "@/lib/rate-limit";

const feedbackSchema = z.object({
  feedback: z.string().trim().min(1, "Missing feedback").max(5000, "Feedback is too long"),
});

export async function sendFeedback(data: { feedback: string }) {
  const session = await getUser();
  if (!session) return { error: "Unauthorized" };

  const rateLimit = await checkRateLimit(`action:feedback:${session.id}`, {
    limit: 5,
    windowMs: 15 * 60 * 1000,
  });
  if (!rateLimit.allowed) {
    return { error: "Too many feedback submissions. Please try again later." };
  }

  const parsed = feedbackSchema.safeParse(data);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message || "Invalid feedback" };
  }

  const { feedback } = parsed.data;

  let resend;
  try {
    resend = await resendHelper();
  } catch (error: any) {
    return { error: error?.message || "Resend API key is not configured" };
  }

  const appName = (process.env.NEXT_PUBLIC_APP_NAME || "OpenAlgon CRM").replace(
    /[\r\n<>]/g,
    ""
  );
  const fromEmail =
    process.env.EMAIL_FROM || process.env.RESEND_FROM_EMAIL || "onboarding@resend.dev";
  const recipient = process.env.FEEDBACK_EMAIL || "info@softbase.cz";

  try {
    await resend.emails.send({
      from: `${appName} <${fromEmail}>`,
      to: recipient,
      subject: `New Feedback from: ${process.env.NEXT_PUBLIC_APP_URL || "OpenAlgon CRM"}`,
      text: `User: ${session.name || "Unknown"} (${session.email})\n\n${feedback}`,
    });
    return { success: true };
  } catch (error) {
    console.error("[FEEDBACK_SEND]", error);
    return { error: "Failed to send feedback" };
  }
}
