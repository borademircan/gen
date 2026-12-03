import Link from "next/link";
import { listApps, planApp } from "@/lib/apps";
import { formatUsd } from "@/lib/pricing";

export default async function AppsPage() {
  const apps = await listApps();
  const plans = await Promise.all(apps.map((a) => planApp(a)));
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Apps</h2>
        <p className="text-sm text-white/60">One-click recipes: fill in a couple of things and they run the right models for you.</p>
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {apps.map((a, i) => {
          const plan = plans[i];
          const ready = plan.every((p) => p.model);
          const cost = plan.reduce((s, p) => s + p.estMicros, 0);
          const steps = plan.length;
          return (
            <li key={a.slug}>
              <Link
                href={`/apps/${a.slug}`}
                className="block h-full space-y-2 rounded-xl border border-white/10 bg-white/5 p-4 hover:border-white/30"
              >
                <p className="font-medium">{a.name}</p>
                <p className="text-sm text-white/60">{a.description}</p>
                <p className="text-xs text-white/40">
                  {ready ? `≈ ${formatUsd(cost)} per run` : "Needs a model that isn't set up"} · {steps} step{steps === 1 ? "" : "s"}
                </p>
              </Link>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-white/40">New apps are JSON recipes in the apps/ folder, loaded with the seed command.</p>
    </div>
  );
}
