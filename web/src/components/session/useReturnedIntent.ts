"use client";

import { useEffect, useRef } from "react";
import type { ReturnAction } from "@/lib/api/types";
import { redeemReturn, type Redeemed, type ReturnOrigin } from "@/lib/return-intent";
import { useSession } from "./SessionProvider";

interface ReturnedIntentHandlers {
  /** The kept action, for the account in `ownerId`, to put back for review. */
  onReturned: (redeemed: Redeemed, ownerId: string) => void;
  /** Whatever was put back belonged to someone else now (sign-out, another account) or to
   * another page: the page clears it. */
  onOwnerLeft: () => void;
}

/** 056 Demo B, AUTH-2: hands this page's kept action to `onReturned` once the user is signed
 * in, exactly once, and only while the same account and page are still here. The page puts
 * it back for review; nothing is sent. The returned function marks a draft the page kept itself
 * through an inline sign-in as the account's, so it leaves with that account too. */
export function useReturnedIntent(
  action: ReturnAction,
  destination: string,
  handlers: ReturnedIntentHandlers,
  origin: ReturnOrigin = "page",
): (userId: string) => void {
  const { user } = useSession();
  const userId = user?.id ?? null;
  const latest = useRef(handlers);
  const restoredFor = useRef<{ userId: string; destination: string } | null>(null);

  useEffect(() => {
    latest.current = handlers;
  });

  useEffect(() => {
    const restored = restoredFor.current;
    if (restored && (restored.userId !== userId || restored.destination !== destination)) {
      restoredFor.current = null;
      latest.current.onOwnerLeft();
    }
  }, [userId, destination]);

  useEffect(() => {
    if (!userId) return;
    const redemption = redeemReturn(action, destination, userId, origin);
    if (!redemption) return;
    let waiting = true;
    void redemption.result.then((redeemed) => {
      if (!waiting || !redemption.settle()) return;
      if (redeemed.kind === "intent") restoredFor.current = { userId, destination };
      latest.current.onReturned(redeemed, userId);
    });
    return () => {
      waiting = false;
    };
  }, [userId, action, destination, origin]);

  return (signedInId: string) => {
    restoredFor.current = { userId: signedInId, destination };
  };
}
