import { Spinner } from "@/components/ui";

/** Shown at once when a page link is clicked, while the page renders on the server (it also lets links prefetch the layout). */
export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="flex flex-1 items-center justify-center p-10 text-ink-faint">
      <Spinner className="size-6" />
    </div>
  );
}
