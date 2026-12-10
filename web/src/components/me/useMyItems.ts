"use client";

import { useEffect, useState } from "react";
import { useSignedInUser } from "@/components/session/useSignedInUser";
import { problemOf } from "@/lib/api/request";
import type { Problem } from "@/lib/api/types";

type Result<Page> = Page | { problem: Problem };

/** One page of the signed-in user's own things, loaded once the session is known. A
 * visitor is sent to sign in first. */
export function useMyItems<Page extends { items: unknown[] }>(
  load: () => Promise<Page>,
  attempt = 0,
): Result<Page> | null {
  const userId = useSignedInUser()?.id;
  const [loaded, setLoaded] = useState<{ userId: string; attempt: number; result: Result<Page> } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let current = true;
    // React can replay this effect before the microtask runs.
    queueMicrotask(async () => {
      if (!current) return;
      const result = await load().catch((error: unknown) => ({ problem: problemOf(error) }));
      if (current) setLoaded({ userId, attempt, result });
    });
    return () => { current = false; };
  }, [userId, load, attempt]);

  return loaded && loaded.userId === userId && loaded.attempt === attempt ? loaded.result : null;
}
