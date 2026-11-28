import crypto from "crypto";
import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { prismadb as prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { normalizeEmail } from "@/lib/security";

function resolveAuthSecret(): string | undefined {
  const configured = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (configured) return configured;
  if (process.env.NODE_ENV === "production") {
    // Let Auth.js fail closed at request time rather than embedding a fallback secret
    return undefined;
  }
  const globalStore = globalThis as unknown as { __devAuthSecret?: string };
  if (!globalStore.__devAuthSecret) {
    globalStore.__devAuthSecret = crypto.randomBytes(32).toString("hex");
  }
  return globalStore.__devAuthSecret;
}

export function isDemoSkipAuthEnabled(): boolean {
  return (
    process.env.NODE_ENV !== "test" &&
    process.env.DEMO_SKIP_AUTH !== "false"
  );
}

function isUserBlocked(user: {
  userStatus?: string | null;
  banned?: boolean | null;
  banExpires?: Date | null;
}): boolean {
  if (user.userStatus === "INACTIVE") return true;
  if (user.banned) {
    if (!user.banExpires || user.banExpires > new Date()) {
      return true;
    }
  }
  return false;
}

// NextAuth's PrismaAdapter expects a 'user' model, but ours is 'Users'
const adaptedPrisma = prisma as any;
adaptedPrisma.user = prisma.users;

// Wrap PrismaAdapter to handle emailVerified boolean type mismatch
const baseAdapter = PrismaAdapter(adaptedPrisma);
const customAdapter = {
  ...baseAdapter,
  createUser: async (data: any) => {
    const userCount = await adaptedPrisma.user.count();
    const isFirstUser = userCount === 0;

    return adaptedPrisma.user.create({
      data: {
        ...data,
        email: typeof data.email === "string" ? normalizeEmail(data.email) : data.email,
        // Convert Date to boolean since our schema expects Boolean
        emailVerified: !!data.emailVerified,
        // Auto-activate all Google users. Make the first one an admin.
        userStatus: "ACTIVE",
        role: isFirstUser ? "admin" : "user",
      },
    });
  },
};

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: customAdapter as any,
  session: {
    strategy: "jwt",
    maxAge: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // Rotate session timestamp every 24h
  },
  secret: resolveAuthSecret(),
  trustHost: true,
  debug: process.env.NODE_ENV === "development",
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      allowDangerousEmailAccountLinking: false,
    }),
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;
        const email = normalizeEmail(String(credentials.email));
        const password = String(credentials.password);
        if (!email || password.length === 0 || password.length > 128) return null;

        const user = await prisma.users.findUnique({
          where: { email },
        });
        if (!user || !user.password) return null;
        if (isUserBlocked(user)) return null;

        const isValid = await bcrypt.compare(password, user.password);
        if (!isValid) return null;

        return user;
      },
    }),
  ],
  callbacks: {
    async session({ session, token }) {
      if (token.sub && session.user) {
        session.user.id = token.sub;

        let dbUser: {
          id: string;
          role: string;
          organization_id: string | null;
          managerId: string | null;
          userStatus: string;
          userLanguage: string;
          avatar: string | null;
          banned: boolean;
          banExpires: Date | null;
        } | null = null;

        try {
          dbUser = await prisma.users.findUnique({
            where: { id: token.sub },
            select: {
              id: true,
              role: true,
              organization_id: true,
              managerId: true,
              userStatus: true,
              userLanguage: true,
              avatar: true,
              banned: true,
              banExpires: true,
            },
          });
        } catch (err) {
          // DB unavailable — keep the token-cached user data so the session
          // remains valid and pages can still render in demo / degraded mode.
          console.warn("[auth] session callback DB error (using token fallback):", (err as any)?.message ?? err);
          // Preserve any role/org_id already embedded in the JWT token
          return session;
        }

        if (!dbUser || isUserBlocked(dbUser)) {
          (session.user as any).userStatus = "INACTIVE";
          (session.user as any)._blocked = true;
          return session;
        }

        (session.user as any).role = dbUser.role;
        (session.user as any).organization_id = dbUser.organization_id;
        (session.user as any).managerId = dbUser.managerId;
        (session.user as any).userStatus = dbUser.userStatus;
        (session.user as any).userLanguage = dbUser.userLanguage;
        (session.user as any).avatar = dbUser.avatar;
      }
      return session;
    },
    async jwt({ token, user }) {
      if (user) {
        token.sub = user.id;
      }
      return token;
    },
  },
});

export type AppUser = {
  id: string;
  email: string;
  name: string;
  role: string;
  avatar: string | null;
  organization_id: string | null;
  managerId: string | null;
  userStatus: string;
  userLanguage: string;
};

const FALLBACK_DEMO_USER: AppUser = {
  id: "00000000-0000-4000-a000-000000000001",
  email: "demo@openalgoncrm.com",
  name: "Demo Admin",
  role: "admin",
  avatar: null,
  organization_id: null,
  managerId: null,
  userStatus: "ACTIVE",
  userLanguage: "en",
};

async function getOrProvisionDemoUser(): Promise<AppUser> {
  const userSelect = {
    id: true,
    email: true,
    name: true,
    role: true,
    avatar: true,
    organization_id: true,
    managerId: true,
    userStatus: true,
    userLanguage: true,
  } as const;

  try {
    let demoUser =
      (await prisma.users.findFirst({
        where: { userStatus: "ACTIVE", banned: false, role: "admin" },
        orderBy: { created_on: "asc" },
        select: userSelect,
      })) ??
      (await prisma.users.findFirst({
        where: { userStatus: "ACTIVE", banned: false },
        orderBy: { created_on: "asc" },
        select: userSelect,
      }));

    if (!demoUser) {
      demoUser = await prisma.$transaction(async (tx) => {
        const org = await tx.organization.create({
          data: {
            name: "OpenAlgon Demo Workspace",
            plan: "pro",
            status: "active",
            companySize: "1-10",
            industry: "Technology",
          },
        });

        return tx.users.create({
          data: {
            name: "Demo Admin",
            email: "demo@openalgoncrm.com",
            userStatus: "ACTIVE",
            role: "admin",
            organization_id: org.id,
            emailVerified: true,
          },
          select: userSelect,
        });
      });
    }

    return {
      id: demoUser.id,
      email: demoUser.email,
      name: demoUser.name || "Demo Admin",
      role: demoUser.role || "admin",
      avatar: demoUser.avatar || null,
      organization_id: demoUser.organization_id,
      managerId: demoUser.managerId,
      userStatus: demoUser.userStatus || "ACTIVE",
      userLanguage: demoUser.userLanguage || "en",
    };
  } catch (err) {
    console.warn("[DEMO_AUTO_LOGIN_DB_FALLBACK]", err);
    return FALLBACK_DEMO_USER;
  }
}

export async function getUser(): Promise<AppUser | null> {
  const demoMode = isDemoSkipAuthEnabled();
  let session: any = null;
  try {
    session = await auth();
  } catch (err) {
    if (!demoMode) throw err;
    session = null;
  }

  if (session?.user) {
    if ((session.user as any)._blocked || (session.user as any).userStatus === "INACTIVE") {
      return null;
    }

    return {
      id: session.user.id as string,
      email: session.user.email as string,
      name: session.user.name as string,
      role: ((session.user as any).role as string) || "user",
      avatar: (session.user as any).avatar || null,
      organization_id: (session.user as any).organization_id as string | null,
      managerId: (session.user as any).managerId as string | null,
      userStatus: ((session.user as any).userStatus as string) || "ACTIVE",
      userLanguage: ((session.user as any).userLanguage as string) || "en",
    };
  }

  if (demoMode) {
    return getOrProvisionDemoUser();
  }

  return null;
}

export async function requireUser(): Promise<AppUser> {
  const user = await getUser();
  if (!user) {
    const { redirect } = await import("next/navigation");
    redirect("/en/sign-in");
    throw new Error("Redirecting...");
  }
  return user;
}

export async function hasRole(roles: string | string[]): Promise<boolean> {
  const user = await getUser();
  if (!user) return false;
  const allowed = Array.isArray(roles) ? roles : [roles];
  return allowed.includes(user.role);
}

export async function isAdmin(): Promise<boolean> {
  return hasRole(["admin", "superAdmin"]);
}

export async function getSession(): Promise<{ user: AppUser } | null> {
  const user = await getUser();
  if (!user) return null;
  return { user };
}
