import { redirect } from "next/navigation";
import { connection } from "next/server";
import { hasAccount } from "@/lib/setup";
import { LoginForm } from "./login-form";

export default async function LoginPage() {
  // A new install has no account yet: it's made in the setup wizard.
  await connection(); // per request: the answer depends on the database, which the build can't see
  if (!(await hasAccount())) redirect("/setup");
  return <LoginForm />;
}
