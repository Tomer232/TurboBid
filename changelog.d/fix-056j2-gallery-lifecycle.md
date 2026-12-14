### Fixed

- Gallery review (056 J2): only the attempt that still owns a review writes its result, so an expired or replaced attempt can no longer turn a newer rejection into an approval, and a listing check that lost its attempt writes nothing.
- A live auction at or past its end takes no gallery change: uploads, removals, retries, reorders and reviews that land after the deadline are refused with `listing_not_editable`, and the public photos stay as they were until the close.
- Adding, correcting, replacing or removing the accepted vehicle licence queues one review of the new gallery evidence instead of leaving every photo unavailable; the colour check waits for that review's paint instead of calling the model separately.
- A queued review that no delivery started within 5 minutes, or a running one past its 60-second lease, shows as unavailable with a retry action, and one retry queues it again. A result that arrives after the review was switched off is not applied.
- Public photos of a gated gallery are served with `Cache-Control: public, no-cache`, so a withdrawn photo stops at once; owner responses carrying `gallery_review` (detail, upload, retry, reorder) are sent with `private, no-store`.
