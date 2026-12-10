### Fixed

- The document reader's Langfuse output masks every field value and quote with the buyer guard: a VIN, a listed name, an ID, a phone, an email or an amount reaches the trace as `[removed]`, while the listing's plate and each field's name, status and page stay readable. The reading returned to listing-service is unchanged (NF-26, spec 043 GD-5).
