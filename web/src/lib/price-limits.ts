/** Spec 044: listing-service's price limits in whole NIS (B-13, L-20). The forms check them
 * before sending; the server checks them again and wins. */
export const MAXIMUM_BID = 5_000_000;
export const MINIMUM_STARTING_PRICE = 500;
/** A higher starting price could never take a bid, and a higher reserve could never be met. */
export const MAXIMUM_STARTING_PRICE = MAXIMUM_BID;
export const MAXIMUM_RESERVE_PRICE = MAXIMUM_BID;

/** The limit each over- or under-limit problem code names in its sentence. */
export const PRICE_LIMIT_OF_CODE: Partial<Record<string, number>> = {
  bid_too_high: MAXIMUM_BID,
  starting_price_too_low: MINIMUM_STARTING_PRICE,
  starting_price_too_high: MAXIMUM_STARTING_PRICE,
  reserve_price_too_high: MAXIMUM_RESERVE_PRICE,
};
