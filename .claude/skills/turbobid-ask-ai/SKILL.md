---
name: turbobid-ask-ai
description: Ask a buyer question on a live TurboBid listing in Chrome and verify the visible AI answer and citations against that car's evidence. Use for live Ask the AI checks in Hebrew or English.
---

Open the deployed listing in a separate Chrome tab. Use the URL from the task or navigate from the live homepage. Confirm the car by its heading. Preserve the user's working tab, especially during an upload. Use the visible listing UI for the entire check. A direct API request or a mocked browser cannot establish this result.

1. Check the relevant evidence first. For example, compare a mileage question against both the mileage value and its source label. For an upload, refresh your tab and check that the new evidence is visible and processing has finished before attributing an answer to it.
2. Use the question the user supplied, or choose one concrete question that a buyer could verify on this car. Questions appear in the listing's Q&A. A signed-out visitor can type and then see “Sign in to ask a question.” Use an authorized buyer session, without posting passwords or personal identifiers in a question.
3. Click the listing's question field, type the question and submit once. Follow the result to the full Q&A entry. If the screen stalls, inspect the existing Q&A before retrying to avoid posting duplicates.
4. Compare each factual claim with the cited source, opening any available citation or matching its label to the visible listing fact. Distinguish registry records, seller claims and document evidence. An answer acknowledging missing evidence can be correct. An unrelated source or an unsupported claim fails; an inaccessible source is unverified. If a human answers later, identify it as a seller reply.

Return the listing link, exact question, answer or short faithful excerpt, the evidence checked, and a verdict (pass, fail or unverified). Describe any sign-in, availability or processing blocker precisely.
