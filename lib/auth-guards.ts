import { getSession } from "@/lib/auth-server";
import { prismadb } from "@/lib/prisma";
import { NextResponse } from "next/server";

export async function requireOwnerOrAdmin(userId: string) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  }

  const isPrivileged =
    session.user.role === "admin" || session.user.role === "superAdmin";
  if (session.user.id !== userId && !isPrivileged) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  if (
    session.user.id !== userId &&
    session.user.role === "admin" &&
    session.user.organization_id
  ) {
    const target = await prismadb.users.findUnique({
      where: { id: userId },
      select: { organization_id: true },
    });
    if (!target || target.organization_id !== session.user.organization_id) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  return { session };
}

export async function requireAdmin() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  }
  if (session.user.role !== "admin" && session.user.role !== "superAdmin") {
    return NextResponse.json(
      { error: "Forbidden - Admin access required" },
      { status: 403 }
    );
  }
  return { session };
}
