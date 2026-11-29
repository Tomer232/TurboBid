# Spec 004: NHTSA corpus and retrieval

## 1. Goal

Stand up agent-service with the data layer the AI features depend on: NHTSA complaints and recalls stored per model year, embedded with Titan Embed v2, and searchable by a hybrid query that can never leak one listing's documents into another. No LLM generation yet; that is 006 and 008.

Implements `docs/spec.md` section 8 ("RAG, built by us") and section 6 (`chunks`, `corpus_model_years`).

```mermaid
flowchart LR
    CLI[pre-load command] --> ING
    W([worker, spec 006]) -->|ensure model year| ING[ingestion]
    ING -->|1. resolve model name| NH([NHTSA API])
    ING -->|2. complaints + recalls| NH
    ING -->|3. store all rows| DB[(Postgres: complaints, recalls)]
    ING -->|4. embed recalls + 300 newest complaints| BR([Bedrock Titan v2])
    ING -->|5. chunks| VEC[(chunks: vector + full-text)]
    Q([search request]) --> F{{filter: make, model, year,<br/>listing id}} --> VEC
    VEC -->|vector top 30| RRF[rank fusion]
    VEC -->|full-text top 30| RRF --> OUT([top 8])
```

## 2. Functional requirements

**Service foundation**

- **A-1** `services/agent` follows the conventions in `docs/specs/README.md`, uses `libs/common`, owns schema `agent`, and gets its own CI job and `contracts/openapi/agent.json`.
- **A-2** Every Bedrock call in this service goes through one client module. Later specs add LLM calls to the same module, so tracing and retries live in one place.

**Ingestion (R-1, R-2, R-5, R-9, R-10)**

- **R-9.a** "Ensure" a model year (make, model, year): if it is `ready` or `not_found`, return it at once. Otherwise start ingestion and return `ingesting`. The caller polls.
- **R-9.b** Name resolution: the caller's make and model come from a VIN decode and may be spelled differently from NHTSA's complaint data ("F-150" and "F150"). Ingestion looks up NHTSA's own model list for that make and year and matches ignoring case, spaces and punctuation. No match: status `not_found`, with zero rows. This is different from a match with zero complaints, which is `ready`.
- **R-9.c** All complaints for the model year are stored with their metadata. All recalls are stored.
- **R-9.d** Every recall is embedded. Of the complaints, the 300 most recently filed are embedded.
- **R-2.a** One chunk per complaint and one per recall. The text sent for embedding is a one-line header (year, make, model, component, date) followed by the summary, cut to about 400 tokens. The stored `text` is the summary.
- **R-10.a** Two "ensure" calls for the same new model year at the same moment start one ingestion.
- **R-10.b** Re-running ingestion for a model year creates no duplicate complaints, recalls or chunks, and does not re-embed chunks that already exist.
- **R-10.c** An ingestion that died (status `ingesting`, no progress for 2 minutes) can be restarted by the next "ensure" call and continues from what is already stored.
- **R-5.a** Each model year records when it was fetched, how many complaints and recalls it has, and how many chunks were embedded.
- **R-1.a** A command pre-loads a list of model years from a file. The default file covers these 30 models for 2012 to 2022: Toyota Camry, Corolla, RAV4, Highlander, Tacoma, Prius; Honda Civic, Accord, CR-V, Pilot, Odyssey; Ford F-150, Escape, Explorer, Fusion, Focus, Mustang; Chevrolet Silverado 1500, Equinox, Malibu, Cruze; Nissan Altima, Sentra, Rogue; Jeep Grand Cherokee, Wrangler; Hyundai Elantra, Sonata; Subaru Outback, Forester. It uses the same code path as "ensure", can be stopped and resumed, and prints progress.
- **R-fail** NHTSA or Bedrock failing during ingestion: retry with backoff 3 times per call, then mark the model year `failed` with the error. The next "ensure" restarts it.

**Embeddings (R-3)**

- **R-3.a** Model `amazon.titan-embed-text-v2:0`, 1024 dimensions, normalised. Model id and dimension are settings and are stored with each model year. A chunk is never compared with a query embedded by a different model or dimension: search refuses if the configured model differs from the stored one.

**Statistics (for C-3, C-4)**

- **ST-1** Complaint statistics for a model year, computed in SQL over all stored complaints: total, counts per component (largest first), earliest and latest filing date. A complaint listing several components counts once for each.
- **ST-2** The recalls of a model year: campaign number, component, summary, consequence, remedy, report date, and the NHTSA link.

**Retrieval (R-4, R-8, Q-7)**

- **R-4.a** Search takes a query text, make, model, year, an optional listing id, an optional component and `top_k` (default 8, max 20).
- **R-4.b** Filter first, then rank. Candidates are NHTSA chunks of exactly that make, model and year, plus, only when a listing id is given, chunks that carry that listing id.
- **Q-7.a** A chunk with a listing id is never returned unless the request names that same listing id. This is enforced in the query's filter, not by post-filtering results.
- **R-4.c** Two rankings over the candidates, vector similarity and Postgres full-text, top 30 each, merged by reciprocal rank fusion. Results carry the fused score, both ranks, the source type and source id, and the text.
- **R-8.a** Document chunks: a route replaces all chunks of one document with the texts it is given (one per service event), tagged with listing id and document id. A second route deletes a document's chunks. Spec 006 calls both.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| Performance | Search returns within 500 ms (p95) with 100,000 chunks. Measured by a script the Builder provides, run by hand; not a CI gate. Vector and full-text indexes exist |
| NF-29 | Query embeddings are traced in Langfuse one by one. Ingestion is traced as one summary per model year (count, tokens, cost, duration), not one trace per complaint |
| NF-22 | Bedrock is called with the environment's AWS credentials. Langfuse keys come from settings. Tracing that fails or is unconfigured never fails a request |
| NF-5 | NHTSA calls have a 10 second timeout and backoff |
| NF-34 | Tests mock NHTSA and Bedrock. The embedder is replaceable by a deterministic fake so retrieval tests run on real Postgres with pgvector |
| NF-1, NF-31, NF-32, NF-35 | As in 001 |

## 4. Interfaces

All under `/internal/v1`; this spec adds no public route.

| Method and path | Success | Error codes |
|---|---|---|
| `POST /corpus/model-years` body `{make, model, year}` | `200` when `ready` or `not_found`; `202` when `ingesting` | `422 validation_error` |
| `GET /corpus/model-years?make=&model=&year=` | `200` status, counts, `fetched_at`, `error` | `404 model_year_not_found` |
| `GET /corpus/complaint-stats?make=&model=&year=` | `200` ST-1 | `404 model_year_not_found`, `409 model_year_not_ready` |
| `GET /corpus/recalls?make=&model=&year=` | `200` ST-2 | same |
| `POST /retrieval/search` | `200` ranked chunks | `422 validation_error`, `409 embedding_model_mismatch`, `503 embedding_unavailable` |
| `PUT /chunks/documents/{document_id}` body `{listing_id, make, model, year, texts[]}` | `200` count | `422`, `503 embedding_unavailable` |
| `DELETE /chunks/documents/{document_id}` | `204` | |

### Tables, schema `agent`

| Table | Columns |
|---|---|
| `corpus_model_years` | `make`, `model`, `year` (key, stored normalised), `nhtsa_model_name`, `status`, `complaint_count`, `recall_count`, `embedded_count`, `embedding_model`, `embedding_dim`, `fetched_at`, `heartbeat_at`, `error` |
| `complaints` | `odi_number` (key), `make`, `model`, `year`, `components`, `date_filed`, `summary`, `crash`, `fire` |
| `recalls` | `campaign_number`, `make`, `model`, `year` (key together), `component`, `summary`, `consequence`, `remedy`, `report_date` |
| `chunks` | `id`, `source_type` (`complaint`, `recall`, `document`, `seller_reply`), `source_id`, `listing_id` (null for NHTSA), `document_id` (null), `make`, `model`, `year`, `component`, `text`, `embedding`, full-text column, `created_at`. Unique on (`source_type`, `source_id`) for NHTSA chunks |

### NHTSA endpoints

Expected: `api.nhtsa.gov/complaints/complaintsByVehicle`, `api.nhtsa.gov/recalls/recallsByVehicle`, and the `api.nhtsa.gov/products/vehicle/...` lists for name resolution. The Builder confirms the exact paths and response fields against the live API, records two real responses as test fixtures, and reports any difference from this table before building on it.

## 5. Acceptance criteria

1. **AC-1** "Ensure" on a new model year returns `202`; after ingestion completes, `200` with `ready`, and the counts match the mocked NHTSA data.
2. **AC-2** With 350 complaints mocked, 350 are stored and exactly the 300 newest have chunks. All recalls have chunks.
3. **AC-3** Name resolution: "F-150", "f150" and "F 150" all resolve to NHTSA's name for that model. An unknown model ends `not_found`. A known model with no complaints ends `ready` with zero.
4. **AC-4** Ten simultaneous "ensure" calls for one new model year cause one set of NHTSA fetches.
5. **AC-5** Ingesting the same model year twice leaves row and chunk counts unchanged and makes no second embedding call for existing chunks.
6. **AC-6** NHTSA failing on every attempt ends in `failed` with the error text; a later "ensure" with NHTSA healthy ends in `ready`.
7. **AC-7** An ingestion left in `ingesting` with a heartbeat older than 2 minutes is restarted by "ensure" and completes without duplicates.
8. **AC-8** Complaint statistics equal a hand count on a fixture, including a complaint with two components counted under both.
9. **AC-9** Search with make, model and year returns only chunks of that model year.
10. **AC-10** Isolation: with document chunks stored for listings A and B of the same model year, a search naming A never returns B's chunks, for any query text, including B's chunk text verbatim. A search with no listing id returns no document chunks at all.
11. **AC-11** A chunk that ranks high on only one of the two rankings can still appear in the fused top 8; a chunk high on both ranks above a chunk high on one.
12. **AC-12** `PUT /chunks/documents/{id}` twice with different texts leaves only the second set. `DELETE` removes them.
13. **AC-13** With the configured embedding model changed after ingestion, search returns `409 embedding_model_mismatch`.
14. **AC-14** Bedrock unavailable during search returns `503 embedding_unavailable` as problem+json.
15. **AC-15** With Langfuse unconfigured or failing, AC-1 and AC-9 still pass.
16. **AC-16** The pre-load command, run on a 2-model fixture and interrupted after the first, finishes the second on the next run without redoing the first.

## 6. Out of scope

Any LLM text generation, the brief and the checks (006), the assistant (008), the labeled evaluation set (013), reading listing documents (006 sends the texts), deployment and running the pre-load against real NHTSA and Bedrock (011, run on the EC2 instance).

## 7. Left to the Builder

Whether ingestion runs as a background task in the API process or as its own process, index types and their parameters, the token-count approximation for the 400-token cut, concurrency of embedding calls, the fusion constant (start at 60), the file format of the pre-load list.
