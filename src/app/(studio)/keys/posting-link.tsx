"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";

/**
 * Links to the posting accounts are /keys#posting all over Gen. The server never sees what's after
 * the #, so the browser opens the tab they're on.
 */
export function PostingLink() {
  const router = useRouter();
  const params = useSearchParams();
  useEffect(() => {
    const open = () => {
      if (location.hash !== "#posting" || params.get("tab") === "accounts") return;
      const next = new URLSearchParams(params);
      next.set("tab", "accounts");
      router.replace(`/keys?${next}#posting`);
    };
    open();
    window.addEventListener("hashchange", open); // the address typed or opened while already on this page
    return () => window.removeEventListener("hashchange", open);
  }, [router, params]);
  return null;
}
