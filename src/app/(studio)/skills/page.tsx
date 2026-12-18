import Link from "next/link";
import { EmptyState, Icon, PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { listSkills } from "@/lib/skills";
import { NewSkillButton } from "./new-skill-button";

// Skills: step-by-step instructions for the assistant, each started in the chat with its /command.
export default async function SkillsPage() {
  const user = await requireUser();
  const skills = await listSkills(user);
  return (
    <div className="space-y-5">
      <PageHeader
        icon="wand"
        eyebrow="Assistant"
        title="Skills"
        description="Step-by-step instructions you write once. Start one in the assistant's chat by typing / and its command. Mark the steps where it should ask you first or wait for your review."
        actions={<NewSkillButton />}
      />
      {skills.length === 0 ? (
        <EmptyState icon="wand" title="No skills yet." action={<NewSkillButton />}>
          Write the steps for something you do often, like turning an episode idea into a script, a voice-over and a thumbnail.
        </EmptyState>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {skills.map((s) => {
            const checks = s.steps.filter((x) => x.check !== "none").length;
            return (
              <li key={s.id}>
                <Link href={`/skills/${s.id}`} className="block h-full space-y-2 rounded-card border border-line bg-surface-2/60 p-4 shadow-card transition-colors hover:border-line-strong hover:bg-white/[0.04]">
                  <p className="font-mono text-caption text-accent-strong">/{s.command}</p>
                  <p className="text-body font-semibold text-ink">{s.name}</p>
                  {s.description && <p className="line-clamp-2 text-caption text-ink-muted">{s.description}</p>}
                  <p className="flex items-center gap-3 text-micro text-ink-faint">
                    <span className="flex items-center gap-1">
                      <Icon name="list" className="size-3.5" />
                      {s.steps.length} {s.steps.length === 1 ? "step" : "steps"}
                    </span>
                    {checks > 0 && (
                      <span className="flex items-center gap-1 text-warning">
                        <Icon name="eye" className="size-3.5" />
                        {checks} {checks === 1 ? "checkpoint" : "checkpoints"}
                      </span>
                    )}
                  </p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
