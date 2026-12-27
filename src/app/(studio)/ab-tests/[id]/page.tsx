import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { getTest } from "@/lib/ab-tests";
import { requireUser } from "@/lib/auth";
import { episodeOptions } from "../episodes";
import { TestView } from "./test-view";

// One A/B test: its question, its verdict so far, and each pair's two sides with their numbers.
export default async function AbTestPage({ params }: PageProps<"/ab-tests/[id]">) {
  const user = await requireUser();
  const test = await getTest(user, (await params).id);
  if (!test) notFound();
  return (
    <div className="mx-auto max-w-4xl space-y-6 pb-24">
      <PageHeader icon="branch" eyebrow="A/B tests" title={test.name} />
      <TestView test={test} episodes={await episodeOptions(user)} />
    </div>
  );
}
