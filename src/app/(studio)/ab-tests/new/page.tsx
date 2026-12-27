import { PageHeader } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { episodeOptions } from "../episodes";
import { TestForm } from "../test-form";

export default async function NewAbTestPage() {
  const user = await requireUser();
  return (
    <div className="mx-auto max-w-3xl space-y-6 pb-24">
      <PageHeader icon="branch" eyebrow="A/B tests" title="New test" description="One question, two versions, one deciding number. The number is fixed once the test's first post is out." />
      <TestForm episodes={await episodeOptions(user)} />
    </div>
  );
}
