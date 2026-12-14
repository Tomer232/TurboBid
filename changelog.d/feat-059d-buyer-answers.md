### Changed

- A question the listing does not answer reads "This listing doesn't say. Sent to the seller." (Hebrew: "אין מידע במודעה. נשלח למוכר."), shown only once listing-service has stored and forwarded it (spec 059D BA-3).
- Buyers and visitors never see which document would answer a question, in the answer card, the conversation, the public Q&A list, a translated question, a partial answer's note or a reopened conversation, including questions stored before this change. The listing-service sends `suggested_document_type` only on the seller's own routes, and the seller sees it privately beside the reply box, on the awaiting-reply page and on their own listing page (spec 059D BA-2, BA-4).
- The assistant opens a buyer answer with the asked fact about the car and its limits, and no longer tells buyers to ask for documents or how a badge or score could improve (spec 059D BA-1).
