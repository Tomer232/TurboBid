### Changed

- The assistant's quote check also drops a sentence whose number, date or month is not held by the evidence it cites (a fact's or badge's text, or the quoted words of a page or seller reply). A full answer that loses such a sentence becomes `partly_answered`, so the seller is asked for that part. Car identity (make, model, year, trim) may be named without a citation.
- The answer prompt tells the model to word seller claims as the seller's, give conflicting values each with its own source, never treat missing evidence as a clean record, draw no conclusions the sources do not state, and answer whether a car plugs in only from `drive_technology`.
