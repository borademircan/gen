import Link from "next/link";
import { Badge, EmptyState, Icon, PageHeader, Section, buttonClass } from "@/components/ui";
import { dueSides, listTests } from "@/lib/ab-tests";
import { requireUser } from "@/lib/auth";
import { ResultLine } from "./result-line";

// A/B tests: two versions of a post on Instagram or LinkedIn, each side read at the same age, and which won.
export default async function AbTestsPage() {
  const user = await requireUser();
  const [tests, due] = await Promise.all([listTests(user), dueSides(user)]);
  const newButton = (
    <Link href="/ab-tests/new" className={buttonClass({ variant: "primary", size: "sm" })}>
      <Icon name="plus" className="size-4" /> New test
    </Link>
  );
  return (
    <div className="space-y-6 pb-24">
      <PageHeader
        icon="branch"
        eyebrow="A/B tests"
        title="A/B tests"
        description="Compare two versions of a post: each side is read at the same age, once, and the wins are counted across pairs."
        actions={newButton}
      />
      {tests.length === 0 ? (
        <EmptyState icon="branch" title="No tests yet." action={newButton}>
          Make a test, then pick the episodes from your calendar that get A and B.
        </EmptyState>
      ) : (
        <>
          {due.length > 0 && (
            <Section title="Due">
              <ul className="space-y-2">
                {due.slice(0, 12).map((d) => (
                  <li key={`${d.pair.id}-${d.side}`}>
                    <Link href={`/ab-tests/${d.test.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control border border-line px-3 py-2.5 hover:border-line-strong">
                      <Badge tone={d.overdue ? "warning" : "neutral"}>{`Test ${d.test.number} · ${d.side}`}</Badge>
                      <span className="min-w-0 flex-1 truncate text-body text-ink">{d.side === "A" ? d.pair.a.title : d.pair.b.title}</span>
                      <span className="text-caption text-ink-muted">
                        {d.overdue ? (d.error ? `Waiting: ${d.error}` : "Being read now") : `Read ${new Date(d.dueAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Section title="Tests">
            <ul className="grid gap-3 md:grid-cols-2">
              {tests.map((t) => (
                <li key={t.id}>
                  <Link href={`/ab-tests/${t.id}`} className="block space-y-2 rounded-card border border-line bg-surface-2/60 p-4 hover:border-line-strong">
                    <div className="flex items-center gap-2">
                      <Badge>{`Test ${t.number}`}</Badge>
                      <span className="text-caption text-ink-muted">
                        {t.platform === "instagram" ? "Instagram" : "LinkedIn"} · {t.kind === "trial" ? "trial reels" : "matched pairs"}
                      </span>
                    </div>
                    <p className="text-lead font-medium text-ink">{t.name}</p>
                    {t.question && <p className="line-clamp-2 text-body text-ink-muted">{t.question}</p>}
                    <p className="text-caption text-ink-soft">
                      <span className="font-medium">A</span> {t.aLabel} · <span className="font-medium">B</span> {t.bLabel}
                    </p>
                    <ResultLine outcome={t.outcome} pairs={t.pairs.length} metric={t.metric} />
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}
    </div>
  );
}
