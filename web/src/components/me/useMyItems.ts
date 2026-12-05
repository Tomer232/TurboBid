"use client";

import { useEffect, useState } from "react";
import { useSignedInUser } from "@/components/session/useSignedInUser";
import { problemOf } from "@/lib/api/request";
import type { Problem } from "@/lib/api/types";

type Loaded<Item> = { items: Item[] } | { problem: Problem } | null;

/** One page of the signed-in user's own things, loaded once the session is known. A
 * visitor is sent to sign in first. */
export function useMyItems<Item>(load: () => Promise<{ items: Item[] }>): Loaded<Item> {
  const user = useSignedInUser();
  const [loaded, setLoaded] = useState<Loaded<Item>>(null);
  const signedIn = user !== undefined;

  useEffect(() => {
    if (!signedIn) return;
    load()
      .then(({ items }) => setLoaded({ items }))
      .catch((error: unknown) => setLoaded({ problem: problemOf(error) }));
  }, [signedIn, load]);

  return loaded;
}
