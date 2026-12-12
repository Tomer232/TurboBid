# 029: Three-source exterior colour check

## Goal

Cross-check exterior body paint in the seller's gallery, the accepted vehicle licence and the transport registry. Run the comparison internally. Keep actionable discrepancies in the existing review flow. Omit the standalone comparison, photo references and processing status from the seller page. This resumes the colour slice of 024d and implements C-20 in the course spec's evidence and AI sections.

## Requirements

- **C-20, L-11.** Use at most eight gallery photos in one structured vision request. All angles form one observation. The model reports visible body paint, supporting photo indices and a judgement for each pair. Poor light, interiors, ambiguous vehicles, mixed paint and unreadable photos cannot establish a single paint colour.
- **C-6, C-10.** Reuse 028 for deterministic text comparison. Three usable, mutually compatible observations clear the colour check. Generic red with light red and white with ivory white are compatible. Light blue conflicts with dark blue even where the third label is generic blue. Red conflicts with white. A known conflicting pair takes precedence over compatibility or missing evidence elsewhere. The model cannot override a deterministic conflict or supply a missing text label.
- **C-2, C-6, C-12.** Preserve current Identity rules for confirmed licence/registry differences and registered changes. A separate photo disagreement can add yellow Identity. A recorded official change remains visible alongside the differing raw labels. The existing explanation covers a photo that agrees with one of the officially differing labels. Colour clearance applies to paint only.
- **D-14, D-15, C-17.** Check first submission, accepted live document additions and rechecks, removals and supported gallery mutations. Use the selected verified licence, following the same ordering as Identity. Previous accepted licence evidence remains authoritative during a staged recheck (027). Show an incomplete pending result for a changed gallery or accepted licence until the review of those inputs completes, unless the current text pair already establishes a discrepancy.

## Interfaces and bounds

- The worker opts into vision with `POST /internal/v1/listings/{id}/evaluate?review_colour=1`. Existing attempt protection applies. Live gallery changes use the existing outbox and queue with `listing.photos_changed` and payload `listing_id`, `request_id`. Nightly evaluation is unchanged and consumes stored review evidence.
- `POST /internal/v1/photos/review` takes one private bucket, up to eight object references and two nullable colour labels. Agent reads from the existing S3 store, scales copies to a 1,024 px long edge, and uses the existing Bedrock vision client. It validates status, bounded paint vocabulary, supporting indices and all three pairwise judgements. It returns structured errors for malformed output or unavailable dependencies.
- Listing detail exposes `colour_check` with overall state, source labels, supporting gallery photo IDs, pair results, photo outcome and the official-change flag. Older listings without a review are incomplete unless the text already proves a discrepancy. Listing reads perform no vision calls.
- The listing database stores the latest raw model review and the selected evidence used for it. The key includes immutable photo IDs, selected licence ID and the two original labels. A per-listing advisory lock serializes vision attempts. Badge publication checks the result against current evidence under the normal listing lock. An identical successful review is reused, and transient failures can be retried by a later explicit check after a five-minute cooldown. The listing-to-agent request has a 25-second timeout. Each generation is capped at 1000 output tokens and the NF-12 submission target remains 90 seconds at p95.
- Images and labels are treated as data. Langfuse traces record the photo count, outcome and token usage. They omit image bytes, labels, S3 keys, plates and identifiers from the review input and output. No new cloud resources or scheduled model jobs.

## Acceptance

1. Three compatible sources show a clear colour result. Explicit dissent by each source shows the raw labels and names the conflicting pairs. The light/generic/dark triangle remains a discrepancy.
2. Missing licence, poor lighting, interiors, ambiguous subject, mixed paint or failed vision leaves the colour check incomplete when no concrete pair conflicts. A confirmed licence/registry conflict remains visible if vision is unavailable. Photos alone cannot make Identity green or red.
3. Initial submission uses the final extracted or missing licence. The worker refreshes after an accepted live add, removal or recheck and after committed photo changes. Duplicate delivery reuses the matching result. A replaced input cannot display an old photo label or reference. Read and nightly paths issue zero vision requests.
4. In both locales, the seller sees no standalone colour check panel. Existing buyer findings and seller actions still work. Automated tests use only synthetic fixtures and mocked services.

## Targeted Audi smoke after deployment

1. As the listing owner, open the existing Audi and note the current licence check status and gallery in My listings. Open the same detail page as a buyer in Hebrew and English. Record only the displayed colour labels and outcomes.
2. From the instance, request one evaluation through the loopback listing service. Enter the listing UUID from the owner view. If the current evidence has yet to be reviewed, expect one exterior vision generation. Check the `exterior_colour_review` trace and inspect the current labels, supporting photos and flagged pairs in the internal result. The targeted endpoint updates badges. The normal worker flow also refreshes the search card.

   ```bash
   read -r -p 'Audi listing UUID: ' listing_id
   curl --fail-with-body --silent --show-error --output /dev/null --request POST \
     "http://127.0.0.1:8001/internal/v1/listings/${listing_id}/evaluate?review_colour=1"
   ```

3. Repeat the identical call after a successful review and reload both pages. Expect the same outcome and no added generation. If the real evidence is inconsistent or unusable, verify the actual discrepancy or incomplete result. Leave the Audi's real evidence in place.

If the first review reports unavailable and its trace shows a timeout, wait for the five-minute cooldown and retry this Audi once. Bedrock's first use of a structured schema can include a compilation step that outlasts the listing request budget. [Bedrock structured output request workflow](https://docs.aws.amazon.com/bedrock/latest/userguide/structured-output.html)

## Out of scope

Damage, body type, make or model inspection, new cloud infrastructure, backfill and deployment.
