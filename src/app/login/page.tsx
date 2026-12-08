import { redirect } from "next/navigation";
import { connection } from "next/server";
import { safeNextPath } from "@/lib/next-path";
import { hasAccount } from "@/lib/setup";
import { LoginForm } from "./login-form";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  // A new install has no account yet: it's made in the setup wizard.
  await connection(); // per request: the answer depends on the database, which the build can't see
  if (!(await hasAccount())) redirect("/setup");
  // Where the sign-in started (e.g. a setup wizard step), so the emailed link goes back there.
  const next = safeNextPath((await searchParams).next);
  return <LoginForm next={next === "/" ? undefined : next} />;
}
