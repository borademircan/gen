import { desc, eq, gte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { spendSummary, startOfUtcMonth } from "@/lib/budget";
import { formatUsd } from "@/lib/pricing";
import { Badge, EmptyState, PageHeader, Panel, StatTile } from "@/components/ui";

const { spendLedger, generations, models } = schema;

function Bar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
      <div className="bg-flare h-full rounded-full" style={{ width: `${pct}%` }} />
    </div>
  );
}

export default async function SpendPage() {
  await requireUser();
  const month = startOfUtcMonth();
  const total = sql<string>`coalesce(sum(${spendLedger.amountMicros}), 0)`;

  const [summary, byModel, recent] = await Promise.all([
    spendSummary(),
    db()
      .select({ name: models.name, total, count: sql<string>`count(*)` })
      .from(spendLedger)
      .innerJoin(generations, eq(generations.id, spendLedger.generationId))
      .innerJoin(models, eq(models.id, generations.modelId))
      .where(gte(spendLedger.createdAt, month))
      .groupBy(models.name)
      .orderBy(desc(total)),
    db()
      .select({
        at: spendLedger.createdAt,
        amount: spendLedger.amountMicros,
        basis: spendLedger.basis,
        model: models.name,
        generationId: spendLedger.generationId,
      })
      .from(spendLedger)
      .leftJoin(generations, eq(generations.id, spendLedger.generationId))
      .leftJoin(models, eq(models.id, generations.modelId))
      .orderBy(desc(spendLedger.createdAt))
      .limit(50),
  ]);

  // Bars are relative to the most expensive model this month (there's no cap to compare to).
  const modelMax = Math.max(1, ...byModel.map((r) => Number(r.total)));

  return (
    <div>
      <PageHeader icon="spend"
        eyebrow="Manage"
        title="Spend"
        description={
          <>
            There are no spending limits; this page is how you keep an eye on cost. Months and days are in UTC. Costs come from providers&apos; published prices
            (BytePlus: their billed token count × price), not from your invoices. Claude (the assistant and scripts) runs on your Claude plan and isn&rsquo;t counted
            here. &ldquo;Simulated&rdquo; rows are the free mock models.
          </>
        }
      />

      <div className="space-y-(--space-section)">
        <section className="grid gap-4 sm:grid-cols-3">
          <StatTile label="Today" value={formatUsd(summary.todayMicros)} icon="clock" />
          <StatTile label="This month" value={formatUsd(summary.monthMicros)} icon="spend" />
          <StatTile label="Running now (estimated)" value={formatUsd(summary.runningMicros)} icon="refresh" />
        </section>

        <div className="grid items-start gap-(--space-section) lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Panel title="This month by model">
            {byModel.length === 0 && <EmptyState icon="spend" title="No spending yet this month." className="py-8" />}
            <ul className="space-y-4">
              {byModel.map((r) => (
                <li key={r.name} className="space-y-1.5">
                  <div className="flex items-baseline justify-between gap-3 text-body">
                    <span className="min-w-0 truncate text-ink">
                      {r.name} <span className="font-mono text-caption tabular-nums text-ink-faint">× {r.count}</span>
                    </span>
                    <span className="font-mono tabular-nums text-ink">{formatUsd(Number(r.total))}</span>
                  </div>
                  <Bar value={Number(r.total)} max={modelMax} />
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title="Latest charges" bodyClassName="px-0 pt-2">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-body">
                <thead className="text-caption text-ink-muted">
                  <tr>
                    <th className="py-2 pr-4 pl-(--space-card) font-normal">When</th>
                    <th className="py-2 pr-4 font-normal">Model</th>
                    <th className="py-2 pr-4 text-right font-normal">Amount</th>
                    <th className="py-2 pr-(--space-card) font-normal">Basis</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((r, i) => (
                    <tr key={i} className="border-t border-line transition-colors hover:bg-white/[0.03]">
                      <td className="py-2 pr-4 pl-(--space-card) whitespace-nowrap text-ink-muted">{r.at.toLocaleString()}</td>
                      <td className="py-2 pr-4 text-ink">
                        {r.generationId ? (
                          <a href={`/library/${r.generationId}`} className="hover:text-accent-strong hover:underline">
                            {r.model ?? "—"}
                          </a>
                        ) : (
                          (r.model ?? "—")
                        )}
                      </td>
                      <td className="py-2 pr-4 text-right font-mono tabular-nums text-ink">{formatUsd(r.amount)}</td>
                      <td className="py-2 pr-(--space-card)">
                        <Badge tone={r.basis === "simulated" ? "neutral" : "info"}>{r.basis === "simulated" ? "simulated" : "list price"}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
