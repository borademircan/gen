import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getSkill } from "@/lib/skills";
import { SkillForm } from "./skill-form";

// One skill: its name, slash command, and steps with their checkpoints.
export default async function SkillPage({ params }: PageProps<"/skills/[id]">) {
  const user = await requireUser();
  const { id } = await params;
  const skill = /^[0-9a-f-]{36}$/i.test(id) ? await getSkill(user, id).catch(() => null) : null;
  if (!skill) notFound();
  // Keyed by the last change, so a change made elsewhere (the assistant) reloads the form.
  return <SkillForm key={skill.updatedAt} skill={skill} />;
}
