import { redirect } from "next/navigation";
import { prismadb } from "@/lib/prisma";
import { getSession } from "@/lib/auth-server";
import { normalizeEmail } from "@/lib/security";

export default async function InviteAcceptPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  // 1. Verify token exists and is valid
  const invite = await prismadb.organizationInvite.findUnique({
    where: { token },
  });

  if (!invite) {
    return (
      <div className="flex flex-col items-center justify-center h-screen space-y-4">
        <h1 className="text-2xl font-bold">Invalid or Expired Invitation</h1>
        <p className="text-muted-foreground">This invitation link is invalid or has expired.</p>
      </div>
    );
  }

  if (invite.expiresAt < new Date()) {
    await prismadb.organizationInvite.deleteMany({ where: { id: invite.id } });
    return (
      <div className="flex flex-col items-center justify-center h-screen space-y-4">
        <h1 className="text-2xl font-bold">Invalid or Expired Invitation</h1>
        <p className="text-muted-foreground">This invitation link has expired.</p>
      </div>
    );
  }

  // 2. Check session
  const session = await getSession();

  if (!session || !session.user) {
    redirect(`/sign-in?callbackUrl=${encodeURIComponent(`/invite/${token}`)}`);
  }

  // 3. Enforce invite email restriction when specified
  if (
    invite.email &&
    normalizeEmail(session.user.email ?? "") !== normalizeEmail(invite.email)
  ) {
    return (
      <div className="flex flex-col items-center justify-center h-screen space-y-4">
        <h1 className="text-2xl font-bold">Invitation Email Mismatch</h1>
        <p className="text-muted-foreground">
          This invitation was issued for a different email address. Please sign in with the invited account.
        </p>
      </div>
    );
  }

  // 4. Atomically consume the single-use invite and attach user to the organization
  const accepted = await prismadb.$transaction(async (tx) => {
    const deleted = await tx.organizationInvite.deleteMany({
      where: { id: invite.id },
    });
    if (deleted.count !== 1) {
      return false;
    }

    await tx.users.update({
      where: { id: session.user.id },
      data: {
        organization_id: invite.organizationId,
      },
    });
    return true;
  });

  if (!accepted) {
    return (
      <div className="flex flex-col items-center justify-center h-screen space-y-4">
        <h1 className="text-2xl font-bold">Invalid or Expired Invitation</h1>
        <p className="text-muted-foreground">This invitation has already been used.</p>
      </div>
    );
  }

  // 5. Redirect to dashboard
  redirect("/");
}
