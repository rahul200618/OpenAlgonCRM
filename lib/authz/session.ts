import { getSession } from "@/lib/auth-server";
import { prismadb } from "@/lib/prisma";
import { AppRole, mapLegacyRole } from "./roles";
import { AuthenticationError, AuthorizationError } from "./errors";

function isDemoFallbackActive(): boolean {
  return (
    process.env.NODE_ENV !== "test" &&
    process.env.DEMO_SKIP_AUTH !== "false"
  );
}

export interface AuthzUser {
  id: string;
  role: AppRole;
  organization_id?: string | null;
}

export async function requireAuthenticated(): Promise<AuthzUser> {
  const session = await getSession();
  const userId = session?.user?.id;
  if (!userId) throw new AuthenticationError();

  let dbUser: {
    id: string;
    role: string;
    organization_id: string | null;
    userStatus: string;
    banned: boolean;
    banExpires: Date | null;
  } | null = null;

  try {
    dbUser = await prismadb.users.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        organization_id: true,
        userStatus: true,
        banned: true,
        banExpires: true,
      },
    });
  } catch (err) {
    if (!isDemoFallbackActive()) throw err;
  }

  if (!dbUser) {
    if (isDemoFallbackActive() && session?.user) {
      return {
        id: session.user.id,
        role: mapLegacyRole(session.user.role),
        organization_id: session.user.organization_id ?? null,
      };
    }
    throw new AuthenticationError();
  }

  if (dbUser.userStatus === "INACTIVE") {
    throw new AuthenticationError();
  }
  if (dbUser.banned && (!dbUser.banExpires || dbUser.banExpires > new Date())) {
    throw new AuthenticationError();
  }

  return {
    id: dbUser.id,
    role: mapLegacyRole(dbUser.role),
    organization_id: dbUser.organization_id,
  };
}

export async function requireRole(
  allowedRoles: ReadonlyArray<AppRole>
): Promise<AuthzUser> {
  const user = await requireAuthenticated();
  if (!allowedRoles.includes(user.role)) {
    throw new AuthorizationError();
  }
  return user;
}

export function isAdmin(user: AuthzUser): boolean {
  return user.role === "admin";
}

export function isManagerOrAdmin(user: AuthzUser): boolean {
  return user.role === "manager" || user.role === "admin";
}
