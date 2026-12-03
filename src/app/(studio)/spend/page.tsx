import { desc, eq, gte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { spendSummary, startOfUtcMonth } from "@/lib/budget";
import { formatUsd } from "@/lib/pricing";

const { spendLedger, generations, models } = schema;

function Bar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
      <div className="h-full bg-emerald-400" style={{ width: `${pct}%` }} />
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
    <div className="space-y-8">
      <section className="grid gap-4 sm:grid-cols-3">
        {[
          { label: "Today", value: formatUsd(summary.todayMicros) },
          { label: "This month", value: formatUsd(summary.monthMicros) },
          { label: "Running now (estimated)", value: formatUsd(summary.runningMicros) },
        ].map((c) => (
          <div key={c.label} className="rounded-xl border border-white/10 bg-white/5 p-4">
            <p className="text-xs text-white/50">{c.label}</p>
            <p className="text-xl font-semibold">{c.value}</p>
          </div>
        ))}
      </section>
      <p className="text-xs text-white/50">
        There are no spending limits; this page is how you keep an eye on cost. Months and days are in UTC. Costs come from providers&apos; published prices
        (BytePlus: their billed token count × price), not from your invoices. Claude (the assistant and scripts) runs on your Claude plan and isn\u2019t counted here. &ldquo;Simulated&rdquo; rows are the free mock models.
      </p>

      <div className="max-w-xl">
        <section className="space-y-3">
          <h2 className="text-sm font-medium text-white/70">This month by model</h2>
          {byModel.length === 0 && <p className="text-sm text-white/40">No spending yet this month.</p>}
          <ul className="space-y-2 text-sm">
            {byModel.map((r) => (
              <li key={r.name} className="space-y-1">
                <div className="flex justify-between gap-3">
                  <span className="truncate">
                    {r.name} <span className="text-white/40">× {r.count}</span>
                  </span>
                  <span>{formatUsd(Number(r.total))}</span>
                </div>
                <Bar value={Number(r.total)} max={modelMax} />
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-medium text-white/70">Latest charges</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-white/50">
              <tr>
                <th className="py-1 pr-4 font-normal">When</th>
                <th className="py-1 pr-4 font-normal">Model</th>
                <th className="py-1 pr-4 text-right font-normal">Amount</th>
                <th className="py-1 font-normal">Basis</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((r, i) => (
                <tr key={i} className="border-t border-white/5">
                  <td className="py-1 pr-4 whitespace-nowrap">{r.at.toLocaleString()}</td>
                  <td className="py-1 pr-4">
                    {r.generationId ? (
                      <a href={`/library/${r.generationId}`} className="hover:underline">
                        {r.model ?? "—"}
                      </a>
                    ) : (
                      (r.model ?? "—")
                    )}
                  </td>
                  <td className="py-1 pr-4 text-right tabular-nums">{formatUsd(r.amount)}</td>
                  <td className="py-1 text-white/50">{r.basis === "simulated" ? "simulated" : "list price"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
