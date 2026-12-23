import { redirect } from "next/navigation";
import { getDashboardSession } from "@/lib/auth/dashboard";
import DashboardClient from "./DashboardClient";

export default async function DashboardPage() {
  const session = await getDashboardSession();
  if (!session) {
    redirect("/login");
  }

  return <DashboardClient userName={session.name} />;
}
