import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { Deck } from "./deck/deck";
import { loadDeck } from "./deck/load";

/** Home: everything you've made, filtered by view and type, with the chat box to make more. */
export default async function HomePage({ searchParams }: PageProps<"/">) {
  const sp = await searchParams;
  // Old links to "/?character=<id>" meant the Image page, which now lives at /image.
  if (typeof sp.character === "string") redirect(`/image?character=${encodeURIComponent(sp.character)}`);
  const user = await requireUser();
  return <Deck data={await loadDeck(user, sp)} />;
}
