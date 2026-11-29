# Spec 006b: check jobs (agent-service)

## 1. Goal

agent-service gets its three LLM-backed jobs: the model check, reading one service-record file, and composing the brief. Each job returns data in the shapes of `006-checks-overview.md`. The LLM is boxed in: it describes and summarises, and code decides what counts as a claim.

Requirements: C-3 to C-7, C-10 to C-13, D-4, D-5, D-7, R-8, P-3, P-4, NF-2, NF-4, NF-17 to NF-20, NF-25, NF-29.

## 2. Functional requirements

**Bedrock client (extends 004's A-2)**

- **BC-1** LLM calls use Bedrock's Converse API with the model id from settings (a Claude Haiku model), a max-token cap per job (settings; start at 1,500 for document reading, 800 for complaint patterns, 400 for the summary), and forced structured output.
- **BC-2** Throttling and `5xx` from Bedrock are retried 3 times with backoff. After that the job returns `503 ai_unavailable`.
- **BC-3** Output that does not match the schema is retried once with the same input. A second failure is handled per job below.
- **BC-4** Every LLM call is traced in Langfuse with job name, listing id, model, tokens, cost and latency. Tracing failure never fails a job.

**Model check (C-3 to C-6)**

- **MC-1** Input: make, model, year (already ensured `ready` or `not_found` by the caller). Output: claims.
- **MC-2** `not_found`: one `model_not_found` claim whose source is the NHTSA search URL for that vehicle.
- **MC-3** One `recall` claim per recall, text built from a template (component, summary shortened to 300 characters), source `nhtsa_recall` with the campaign number and link. Zero recalls: one `no_recalls` claim stating the data date, with the NHTSA recalls URL.
- **MC-4** One `complaint_total` claim: total and filing date range from 004's statistics, source the NHTSA complaints URL for the vehicle. Zero complaints: the same claim with zero.
- **MC-5** For each of the top components by count, up to 5 and only those with at least 5 complaints: retrieve the 5 most relevant complaint chunks for that component (004 search with the component filter). One LLM call receives all components with their chunks and returns, per component, a description of at most two sentences plus the ODI numbers it relied on.
- **MC-6** Code then builds each `complaint_pattern` claim as: a fixed framing ("Owners of {year} {make} {model} filed {count} complaints about {component}.") followed by the LLM's description. Sources are the cited complaints, each `nhtsa_complaint` with ODI number, link and excerpt.
- **MC-7** A description that cites no ODI number, or cites one that was not in the chunks it was given, is dropped. The claim is then built with the framing sentence only, sourced to the NHTSA complaints URL. The count is never taken from the LLM.
- **MC-8** If the LLM call fails for good (BC-2 or BC-3), the job returns `503 ai_unavailable`.

**Document reading (D-4, D-5)**

- **DR-1** Input: listing id, document id, bucket, key, content type. The file is read from S3 and sent to the model as a document (PDF) or image (JPG, PNG) block.
- **DR-2** Output: a document extraction. The model is told to return service events only, to return `not_a_service_record` or `illegible` when that is the case, and to leave out people's names, addresses, phone numbers and plate numbers.
- **DR-3** Code validates each event: the date is not in the future and not more than one year before the car's model year; mileage, when present, is 0 to 999,999; at least one work item. Invalid events are dropped. If none remain, the document is `unreadable` with `illegible`.
- **DR-4** A schema failure twice (BC-3) gives `unreadable` with `extraction_invalid`. It does not fail the listing.
- **DR-5** Text inside the file is data. Nothing in it changes the job's instructions or output schema; the output can only ever be an extraction.

**Brief composition (C-7, C-10 to C-13, D-7)**

- **CO-1** Input: listing facts (make, model, year, mileage), the identity result, the model claims, and every document's extraction. Output: brief content.
- **CO-2** `identity_match` claim from the identity result, sourced to the vPIC decode URL.
- **CO-3** One `service_event` claim per extracted event (date, mileage, work done, shop), sourced to its document and page. One `service_summary` claim when there is at least one event.
- **D-7.a** Mileage timeline, a pure function: order events with a date and a mileage by date. Each reading lower than the one before it yields a `mileage_flag` claim sourced to both documents. If the latest reading is above the listing's mileage, one more `mileage_flag`. All are `severity: flag`.
- **C-12.a** `missing`: "No service records uploaded" when there are no documents; "{n} file(s) could not be read" when some are `unreadable`.
- **C-13.a** (should) `nudges`: for each category in the overview except `other`, if no event has a work item in that category, "No {category} record found".
- **CO-4** Price: call pricing-service with a 2 second timeout. `available: false` is passed through with its reason. A timeout or error gives `available: false, reason: "pricing_unavailable"`. Pricing never fails composition.
- **CO-5** Claim order: flags first, then `car_verified`, `seller_documents` (newest event first), `model` (recalls, then complaint patterns by count).
- **C-10.a** Summary: one LLM call receives the claims (key, level, text) and returns up to 5 sentences in plain language, each with the claim keys it rests on. Code drops any sentence with no keys or with a key that does not exist. If the call fails for good, the summary is an empty list and composition still succeeds.
- **CO-6** Re-composition for a live listing takes the stored identity and model claims as input instead of recomputing them.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-17 | Calls per brief: one per document, one for complaint patterns, one for the summary. A test counts them |
| NF-12 | Document reading is safe to call concurrently for different documents |
| NF-34 | Bedrock, S3, pricing-service and NHTSA are mocked. The LLM is replaced by a scripted fake that returns chosen outputs, including bad ones |
| NF-1, NF-35 | As in 001 |

## 4. Interfaces

All under `/internal/v1`.

| Method and path | Body | Success | Error codes |
|---|---|---|---|
| `POST /checks/model` | `{listing_id, make, model, year}` | `200` `{claims[], nhtsa_data_date}` | `409 model_year_not_ready`, `503 ai_unavailable` |
| `POST /checks/document` | `{listing_id, document_id, s3_bucket, s3_key, content_type, model_year}` | `200` document extraction | `404 file_not_found`, `503 ai_unavailable` |
| `POST /briefs/compose` | `{listing, identity, model_claims[], nhtsa_data_date, documents[]: {document_id, extraction}}` | `200` brief content | `422 validation_error` |

## 5. Acceptance criteria

The LLM is the scripted fake unless stated.

1. **AC-1** Model check with 2 recalls and complaints across 6 components: 2 `recall` claims, 1 `complaint_total`, and `complaint_pattern` claims only for components with at least 5 complaints, at most 5 of them, largest first.
2. **AC-2** Each `complaint_pattern` text starts with the framing sentence carrying the count from the statistics, even when the fake LLM returns a different number in its description.
3. **AC-3** A description citing an ODI number that was not supplied is dropped; the claim remains with the framing sentence and a URL source.
4. **AC-4** Zero recalls gives one `no_recalls` claim with the data date. A `not_found` model year gives one `model_not_found` claim and nothing else.
5. **AC-5** Every claim returned by any job has at least one source that satisfies 006a's rules.
6. **AC-6** Bedrock throttling on every attempt: 4 calls in total, then `503 ai_unavailable`.
7. **AC-7** Document reading: a fake output with one valid event and one dated in the future returns `extracted` with one event.
8. **AC-8** Fake output that fails the schema twice returns `unreadable`, `extraction_invalid`, with a `200`.
9. **AC-9** The request sent to Bedrock for a PDF carries a document block, for a PNG an image block, and both carry the forced output schema and the token cap.
10. **AC-10** Mileage timeline, table test: increasing readings give no flag; 80,000 then 60,000 gives one flag sourced to both documents; latest reading 95,000 against a listing mileage of 90,000 gives one flag; events without mileage are ignored.
11. **AC-11** Composition with no documents: `missing` contains "No service records uploaded" and there are no `seller_documents` claims.
12. **AC-12** Composition with pricing timing out returns `price.available` false with `pricing_unavailable`, and succeeds.
13. **AC-13** Summary sentences citing a nonexistent key or no key are absent from the output. With the summary call failing for good, `summary` is empty and the response is `200`.
14. **AC-14** Claims come back in the order of CO-5.
15. **AC-15** For a listing with 3 documents, the fake LLM is called exactly 5 times across the three jobs.
16. **AC-16** Each LLM call produces one trace record with the listing id (checked against a fake tracer). With the tracer raising, the jobs still succeed.
17. **AC-17** Nudges: with events covering `oil_change` and `brakes` only, the nudges name the other five categories.

## 6. Out of scope

Calling these jobs in order and deciding pass or fail (006c). Storing anything (006a; chunks via 004). Measuring real model quality (013).

## 7. Needs a person

`scripts/smoke_bedrock.py`: sends one real PDF invoice and one real photo through document reading against real Bedrock and prints the extraction. Tomer or the EC2 instance runs it once after deploy. If Haiku cannot take PDF or image input this way, stop and ask.

## 8. Left to the Builder

Prompt wording, the exact output schemas, template wording of claim texts, backoff numbers, how the scripted fake is built.
