// The emailed link lands here. Signing in takes a button press (a POST), so email
// scanners that pre-fetch links can't use up the one-time token.
export default async function VerifyPage({ searchParams }: PageProps<"/auth/verify">) {
  const { token, next } = await searchParams;
  const value = typeof token === "string" ? token : "";
  const nextPath = typeof next === "string" ? next : "";

  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <form method="post" action="/auth/confirm" className="w-full max-w-sm space-y-4 rounded-xl border border-white/10 bg-white/5 p-6">
        <h1 className="text-xl font-semibold">Sign in to Gen</h1>
        {value ? (
          <>
            <input type="hidden" name="token" value={value} />
            {nextPath && <input type="hidden" name="next" value={nextPath} />}
            <button className="w-full rounded-lg bg-white px-3 py-2 font-medium text-black">Continue</button>
          </>
        ) : (
          <p className="text-sm text-red-400">This link is missing its token. Request a new one from the sign-in page.</p>
        )}
      </form>
    </main>
  );
}
