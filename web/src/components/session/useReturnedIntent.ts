"use client";

import { useEffect, useRef } from "react";
import type { ReturnAction } from "@/lib/api/types";
import { redeemReturn, settleReturn, type Redeemed } from "@/lib/return-intent";
import { useSession } from "./SessionProvider";

/** 056 Demo B, AUTH-2: hands this page's kept action to `onReturned` once the user is signed
 * in, exactly once. The page puts it back for review; nothing is sent. */
export function useReturnedIntent(
  action: ReturnAction,
  destination: string,
  onReturned: (redeemed: Redeemed) => void,
): void {
  const { user } = useSession();
  const callback = useRef(onReturned);

  useEffect(() => {
    callback.current = onReturned;
  });

  useEffect(() => {
    if (!user) return;
    const redemption = redeemReturn(action, destination);
    if (!redemption) return;
    let mounted = true;
    void redemption.then((redeemed) => {
      if (!mounted) return;
      settleReturn(action, destination);
      callback.current(redeemed);
    });
    return () => {
      mounted = false;
    };
  }, [user, action, destination]);
}
