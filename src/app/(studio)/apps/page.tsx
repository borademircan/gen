import Link from "next/link";
import { listApps, planApp } from "@/lib/apps";
import { formatUsd } from "@/lib/pricing";
import { Card, PageHeader, Thumb, coverFor } from "@/components/ui";
import { ConfirmDeleteButton } from "../confirm-delete-button";

export default async function AppsPage() {
  const apps = await listApps();
  const plans = await Promise.all(apps.map((a) => planApp(a)));
  return (
    <div>
      <PageHeader icon="apps" title="Apps" description="One-click recipes: fill in a couple of things and they run the right models for you." />
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {apps.map((a, i) => {
          const plan = plans[i];
          const ready = plan.every((p) => p.model);
          const cost = plan.reduce((s, p) => s + p.estMicros, 0);
          const steps = plan.length;
          return (
            <li key={a.slug}>
              <Card className="flex h-full flex-col gap-4 transition-colors duration-(--dur-fast) hover:border-line-strong">
                <Link href={`/apps/${a.slug}`} className="block flex-1 space-y-3">
                  <Thumb gradient={coverFor(a.slug)} icon="apps" className="text-ink" />
                  <div className="space-y-1">
                    <p className="text-lead font-medium text-ink">{a.name}</p>
                    <p className="text-body text-ink-muted">{a.description}</p>
                  </div>
                </Link>
                <div className="flex items-center justify-between gap-3 border-t border-line pt-3">
                  <p className={`text-caption ${ready ? "text-ink-muted" : "text-warning"}`}>
                    {ready ? <span className="font-mono tabular-nums">≈ {formatUsd(cost)} per run</span> : "Needs a model that isn't set up"} ·{" "}
                    <span className="font-mono tabular-nums">{steps}</span> step{steps === 1 ? "" : "s"}
                  </p>
                  <ConfirmDeleteButton url={`/api/apps/${a.slug}`} name={a.name} question="Delete app? Past runs stay in the Library." />
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
