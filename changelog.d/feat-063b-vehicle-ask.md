### Added

- Ask now uses the Ministry model catalog for the listing's exact model key. A question that names equipment, such as a sunroof, a reverse camera or the seat count, is sent with that field's known catalog value, its paired installation source and the candidates of an ambiguous phrase. Any other question gets the known equipment, count and category values as a compact list grouped by topic. A missing, invalid, conflicting or stale value is left out, so it is never read as absent. Each catalog fact has an id derived from the listing, the model key, the catalog load, the field, its value and the dictionary revision. A verified registry fact with the same value keeps its own id. No fact row is written.
- Registry wording in English and Hebrew for every buyer-facing catalog field, such as "The registry lists Sunroof (roof window) for this model and year." / "לפי מרשם הרכב, בדגם ובשנת הייצור האלה יש חלון בגג.". A catalog citation is scoped to the model, not this car.
- A simple catalog question, such as "Does this Polo GTI have a sunroof?", is answered from the registry wording and the field's caveat with no model call. It still goes through the quote check, the guard, tracing and storage. A question with other intent, an ambiguous or unsupported phrase, an unknown value, a disagreeing fact, or a seller reply or document passage about the same field goes to the assistant.

### Changed

- A question that only points, such as "Does it have one?", is no longer sent. The bar asks which feature the buyer means. agent-service declines such a question without a model call and without a seller request.

### Fixed

- A reply that came back while the car page was between two language mounts was dropped, so the question ended in silence. The next bar now shows it once.
- The question bar waits at most 40 seconds. A reply that never comes, or a success it cannot show (an answered question with no sentence, an unknown status, another car), is no longer shown as sent. The bar then reads the published list once, for at most 8 seconds. It shows a question only when exactly one showable question with the same car, asker and text was stamped after the send, measured on the server's clock. An earlier identical question, two candidates, a list with no server time, or a list that does not come leaves the outcome unconfirmed. The bar then says so, keeps the draft and unlocks, and nothing is sent again.
- listing-service treats an answered or partly answered result with no sentence, or with a blank sentence, as a failed answer (503, retryable), never a stored blank answer.
