import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Button, Card, Notice, PageHeader } from "@/components/ui";
import { approveConnectorQuote, getConnectorQuote } from "@/lib/agent";
import { requireUser } from "@/lib/auth";
import { InputError } from "@/lib/generations";
import { formatUsd } from "@/lib/pricing";

// Where a quote made through Gen's Claude connector is approved: Claude gives the person this
// link, and nothing paid starts until they press Approve here, signed in to Gen.

async function approve(formData: FormData) {
  "use server";
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  try {
    await approveConnectorQuote(user, id);
  } catch (e) {
    redirect(`/approve/${id}?error=${encodeURIComponent(e instanceof InputError ? e.message : "That failed on the server")}`);
  }
  redirect(`/approve/${id}`);
}

export default async function ApprovePage({ params, searchParams }: PageProps<"/approve/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  const sp = await searchParams;
  const q = await getConnectorQuote(user, id);
  if (!q) notFound();
  const error = typeof sp.error === "string" ? sp.error : null;
  const ids = q.generationIds ?? [];

  return (
    <div className="max-w-2xl">
      <PageHeader icon="check" eyebrow="Claude" title={q.isDelete ? "Confirm the delete" : "Approve the job"} description="Claude asked Gen to do this. Nothing has run or been charged until you approve it here." />
      <Card className="space-y-4">
        <p className="text-lead text-ink">{q.summary}</p>
        {!q.isDelete && <p className="text-body text-ink-muted">Estimated cost: {formatUsd(q.estMicros)}</p>}
        {error && <Notice tone="danger">{error}</Notice>}
        {q.usedAt ? (
          <div className="space-y-2">
            <Notice tone="success">{q.isDelete ? "Done." : "Approved and started. Tell Claude, and it can check how it's going."}</Notice>
            {ids.length > 0 && (
              <ul className="flex flex-wrap gap-2 text-body">
                {ids.map((g, i) => (
                  <li key={g}>
                    <Link href={`/library/${g}`} className="text-accent-strong underline-offset-2 hover:underline">
                      Open result {ids.length > 1 ? i + 1 : ""}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : q.expired ? (
          <Notice tone="warning">This quote has expired (quotes last an hour). Ask Claude for a new one.</Notice>
        ) : (
          <form action={approve}>
            <input type="hidden" name="id" value={q.id} />
            <Button type="submit" variant={q.isDelete ? "danger" : "flare"} icon={q.isDelete ? "trash" : "check"}>
              {q.isDelete ? "Delete" : `Approve (${formatUsd(q.estMicros)})`}
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}
