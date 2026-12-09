import { Button, Notice, AppIcon } from "@/components/ui";

// The emailed link lands here. Signing in takes a button press (a POST), so email
// scanners that pre-fetch links can't use up the one-time token.
export default async function VerifyPage({ searchParams }: PageProps<"/auth/verify">) {
  const { token, next } = await searchParams;
  const value = typeof token === "string" ? token : "";
  const nextPath = typeof next === "string" ? next : "";

  return (
    <main className="bg-aurora flex flex-1 items-center justify-center p-6">
      <form method="post" action="/auth/confirm" className="glass-3 w-full max-w-sm space-y-5 rounded-panel p-7">
        <AppIcon className="size-12" />
        <h1 className="text-headline font-semibold text-ink">Sign in to Gen</h1>
        {value ? (
          <>
            <input type="hidden" name="token" value={value} />
            {nextPath && <input type="hidden" name="next" value={nextPath} />}
            <Button type="submit" variant="flare" size="lg" icon="right" className="w-full">
              Continue
            </Button>
          </>
        ) : (
          <Notice tone="warning">This link is missing its token. Request a new one from the sign-in page.</Notice>
        )}
      </form>
    </main>
  );
}
