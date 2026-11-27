import { Button } from "@/components/ui/button";
import { getSession } from "@/lib/auth-server";
import { prismadb } from "@/lib/prisma";
import Link from "next/link";
import { redirect } from "next/navigation";
import TryAgain from "./components/TryAgain";
import {
  Card,
  CardContent,
  CardDescription,
  CardTitle,
} from "@/components/ui/card";

const InactivePage = async () => {
  const session = await getSession();

  if (!session || session.user.userStatus !== "INACTIVE") {
    return redirect("/");
  }

  const adminUsers = session.user.organization_id
    ? await prismadb.users.findMany({
        where: {
          role: "admin",
          userStatus: "ACTIVE",
          organization_id: session.user.organization_id,
        },
        select: {
          id: true,
          name: true,
          email: true,
        },
      })
    : [];

  return (
    <Card className="p-10 space-y- m-10">
      <CardTitle className="flex justify-center py-10">
        Your account has been deactivated by Admin
      </CardTitle>
      <CardDescription className="py-3">
        Hi, your {process.env.NEXT_PUBLIC_APP_NAME} account has been disabled.
        Ask someone in your organization to activate your account again.
      </CardDescription>
      <CardContent>
        <h2 className="flex justify-center text-xl">Admin List</h2>
        <div className="flex flex-wrap justify-center">
          {adminUsers.map((user) => (
            <div
              key={user.id}
              className="flex flex-col p-5 m-2 gap-3 border rounded-md"
            >
              <div>
                <p className="font-bold">{user.name}</p>
                <p>
                  <Link href={`mailto:${user.email}`}>{user.email}</Link>
                </p>
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-col md:flex-row space-x-2 justify-center items-center pt-5">
          <Button asChild>
            <Link href="/sign-in">Log-in with another account</Link>
          </Button>
          <p>or</p>
          <TryAgain />
        </div>
      </CardContent>
    </Card>
  );
};

export default InactivePage;
