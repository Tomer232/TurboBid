const ON = new Set(["1", "true", "yes", "on"]);

/** ADR 017: listing-service's `SELLER_DRAFTS_ENABLED`, which the web process reads from the same
 * settings file. Off by default: Sell keeps the sell chat until the switch is on, and turning it
 * off again is the rollback. */
export function sellerDraftsEnabled(): boolean {
  return ON.has((process.env.SELLER_DRAFTS_ENABLED ?? "").toLowerCase());
}
