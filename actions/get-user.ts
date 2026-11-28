import { prismadb } from "@/lib/prisma";
import { getSession } from "@/lib/auth-server";

function isDemoFallbackActive(): boolean {
  return (
    process.env.NODE_ENV !== "test" &&
    process.env.DEMO_SKIP_AUTH !== "false"
  );
}

export const getUser = async () => {
  const session = await getSession();
  if (!session?.user?.id) {
    throw new Error("User not found");
  }

  let data: any = null;
  try {
    data = await prismadb.users.findUnique({
      where: {
        id: session.user.id,
      },
    });
  } catch (err) {
    if (!isDemoFallbackActive()) throw err;
  }

  if (data) return data;

  if (isDemoFallbackActive()) {
    return {
      id: session.user.id,
      v: 0,
      account_name: "OpenAlgon Demo Workspace",
      avatar: session.user.avatar ?? null,
      email: session.user.email,
      created_on: new Date(),
      lastLoginAt: new Date(),
      name: session.user.name,
      password: null,
      username: "demo",
      phone: null,
      userStatus: session.user.userStatus || "ACTIVE",
      userLanguage: session.user.userLanguage || "en",
      role: session.user.role || "admin",
      emailVerified: true,
      image: null,
      updated_at: new Date(),
      banned: false,
      banReason: null,
      banExpires: null,
      organization_id: session.user.organization_id ?? null,
      managerId: session.user.managerId ?? null,
      round_robin_index: 0,
      supabase_uid: null,
      weight: 1,
    };
  }

  throw new Error("User not found");
};
