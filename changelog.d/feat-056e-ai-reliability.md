### Changed

- A buyer answer never keeps a sentence that calls the car accident free, says a bid, purchase or message was made, advises buying or bidding, or states the live auction price, bids or time left, whatever it cites. Such an answer with nothing else left is declined; a dropped no-accident claim leaves the answer partly answered. A seller's own claim stays when it is worded and cited as the seller's (spec 056E E3 to E5).
- An instruction planted in a document or a seller's reply can no longer be quoted as evidence, and an answer that repeats its marker words or the assistant's own instructions is dropped (spec 056E E7, E13).
- An empty, malformed or schema-breaking final answer, or one that claims an answer with no sentence text, is now the retryable `503 ai_unavailable` with `Retry-After`, also after the model asked for the seller; it no longer becomes `not_provided` with a seller document suggestion (ADR 015, spec 056E E11, superseding spec 031 AC-12). An answer of uncited prose only, or a run that tried a tool the assistant does not have and answered nothing, is declined and never relayed (spec 056E E8).

### Fixed

- A quote can no longer join the facts on both sides of a planted instruction: it must be one contiguous stretch of the source with no instruction in it. Marker words planted in the question are refused like those in a source, and the partial-answer note is screened for them too (spec 056E E7, E10).
- A seller's no-accident claim stands only when the cited seller reply makes that claim; a quote about something else no longer backs it. Advice and completed-action wording is caught with curly apostrophes and contractions such as "I’d recommend buying it" and "Bid placed", in Hebrew and English, while dated findings such as "no accidents in the last 3 years" are kept (spec 056E E3, E5).
