"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { unverified, type BidRecovery } from "./bid-recovery";
import type { BidOutcomeCheck } from "./bid-controls";

export interface BidOutcomeChecker {
  /** null until a bid request ends with an unknown outcome. */
  check: BidOutcomeCheck | null;
  /** Reads the auction and the viewer's bids afresh. Never places a bid. */
  verify: () => void;
  /** Drops the check, when the person starts a fresh, explicitly confirmed bid. */
  forget: () => void;
}

/** 056 Demo G, G2 lost 201: holds the form's check of a bid whose answer never arrived, and
 * runs `recoverBid` only when asked: after the failed request, or on "Check again". */
export function useBidOutcomeCheck(recoverBid: () => Promise<BidRecovery>): BidOutcomeChecker {
  const [check, setCheck] = useState<BidOutcomeCheck | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const verify = useCallback(() => {
    setCheck("checking");
    void recoverBid()
      .catch(() => unverified("failed"))
      .then((recovery) => {
        if (mounted.current) setCheck(recovery);
      });
  }, [recoverBid]);
  const forget = useCallback(() => setCheck(null), []);

  return { check, verify, forget };
}
