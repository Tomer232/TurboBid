"use client";

import { useEffect, useState } from "react";
import { useSession } from "@/components/session/SessionProvider";
import { getAwaitingReplies } from "@/lib/api/listing-browser";
import type { DocumentType } from "@/lib/api/types";

const NONE: ReadonlyMap<string, DocumentType> = new Map();

/** 059D BA-4: the car page reads the redacted public questions, so the listing's seller gets
 * each waiting question's suggested document from their own awaiting-reply route instead, keyed
 * by question id and kept to this listing. A buyer, a visitor or a failed or slow read gets
 * none, and the reply box works without it. The result belongs to one account and one
 * listing, so a sign-out, an account switch or another car drops it. */
export function useSellerSuggestions(listingId: string, sellerId: string): ReadonlyMap<string, DocumentType> {
  const { user } = useSession();
  const sellerUserId = user?.id === sellerId ? sellerId : null;
  const [loaded, setLoaded] = useState<{ userId: string; listingId: string; suggestions: Map<string, DocumentType> } | null>(null);

  useEffect(() => {
    if (sellerUserId === null) return;
    let current = true;
    getAwaitingReplies()
      .then(({ items }) => {
        const suggestions = new Map<string, DocumentType>();
        for (const item of items) {
          if (item.listing_id === listingId && item.suggested_document_type) {
            suggestions.set(item.id, item.suggested_document_type);
          }
        }
        return suggestions;
      })
      .catch(() => new Map<string, DocumentType>())
      .then((suggestions) => {
        if (current) setLoaded({ userId: sellerUserId, listingId, suggestions });
      });
    return () => {
      current = false;
      // Coming back to this account or car later reads afresh rather than showing an old answer.
      setLoaded(null);
    };
  }, [sellerUserId, listingId]);

  if (sellerUserId === null || loaded?.userId !== sellerUserId || loaded.listingId !== listingId) return NONE;
  return loaded.suggestions;
}
