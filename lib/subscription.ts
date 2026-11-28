import { prismadb } from "@/lib/prisma";
import { getSession } from "@/lib/auth-server";

const DAY_IN_MS = 86_400_000;

export const checkSubscription = async () => {
  if (
    process.env.NODE_ENV !== "test" &&
    process.env.DEMO_SKIP_AUTH !== "false"
  ) {
    return true;
  }

  const session = await getSession();
  const organizationId = session?.user?.organization_id;

  if (!organizationId) {
    return false;
  }

  const org = await prismadb.organization.findUnique({
    where: {
      id: organizationId,
    },
    select: {
      razorpaySubscriptionId: true,
      razorpayCurrentPeriodEnd: true,
      razorpayCustomerId: true,
      razorpayPlanId: true,
      createdAt: true,
    },
  });

  if (!org) {
    return false;
  }

  const isSubValid =
    org.razorpayPlanId &&
    org.razorpayCurrentPeriodEnd?.getTime()! + DAY_IN_MS > Date.now();

  return !!isSubValid;
};
