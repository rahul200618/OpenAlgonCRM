import { Button } from "@/components/ui/button";
import { getSession } from "@/lib/auth-server";
import { prismadb } from "@/lib/prisma";
import Link from "next/link";
import { redirect } from "next/navigation";
import TryAgain from "./components/TryAgain";

const PendingPage = async () => {
  const session = await getSession();

  if (!session || session.user.userStatus !== "PENDING") {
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
    <div className="flex flex-col space-y-5 justify-center items-center max-w-3xl border rounded-md p-10 shadow-md">
      <div className="flex flex-col">
        <h1 className="text-3xl">
          {process.env.NEXT_PUBLIC_APP_NAME} - your account must be allowed by
          Admin
        </h1>
        <p>
          Hi, welcome to {process.env.NEXT_PUBLIC_APP_NAME}. Ask someone in your
          organization to approve your account. If you are first user call to
          tech support to enable account.
        </p>
      </div>
      <div className="flex flex-col justify-center ">
        <h2 className="flex justify-center text-xl">Admin List</h2>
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
      <div className="flex flex-col md:flex-row space-x-2 justify-center items-center">
        <Button asChild>
          <Link href="/sign-in">Log-in with another account</Link>
        </Button>
        <p>or</p>
        <TryAgain />
      </div>
    </div>
  );
};

export default PendingPage;
