# Spec 004: chunks and retrieval

> **Superseded in part (6 Dec 2026):** liens are no longer checked (ADR 004, spec 018). Every mention of `lien_report`, `lien_remark`, `active_pledges`, `history.active_pledge` or `history.no_pledge` below is void.

## 1. Goal

Stand up agent-service with the data layer every AI feature reads: one `chunks` table holding document text, listing cards and per-model statistics, embedded with Titan Embed v2, and searched by a fused vector and full-text query that can never return one listing's documents to another. No text generation and no document reading here; those are 006 and 008.

Implements `docs/spec.md` section 6 (`chunks`) and section 8 ("RAG, built by us"). Matches `docs/requirements.md` version 3: R-1 to R-4, the storage half of R-5, and Q-7.

```mermaid
flowchart LR
    subgraph callers [Callers, later specs]
        D([006: document pages])
        C([006: listing card text])
        M([006, worker: model key])
        Q([008: question for a listing])
        F([008: find me a car])
    end
    D -->|PUT document chunks| ST[store<br/>cut, prefix, embed]
    C -->|PUT listing card| ST
    M -->|PUT model stats| ST
    ST -->|read the stats row| L[listing-service<br/>/registry/model-stats]
    ST -->|embed| BR([Bedrock<br/>Titan Embed v2])
    ST --> DB[(agent.chunks<br/>vector + full-text)]
    Q -->|search, listing id required| S1{{filter in SQL:<br/>this listing's documents<br/>+ its model's stats}}
    F -->|rank these listing ids| S2{{filter in SQL:<br/>cards of these ids}}
    S1 --> DB
    S2 --> DB
    DB -->|vector top 30| RRF[reciprocal<br/>rank fusion]
    DB -->|full-text top 30| RRF --> OUT([top k])
```

Who writes the text: listing-service owns facts, so it renders the listing card (R-5, in spec 006) and sends it as text. Document page texts come from document reading (006). agent-service only cuts, embeds, stores and searches. The one thing it fetches itself is the per-model statistics row, from the route spec 014 built for it.

## 2. Functional requirements

**Service foundation**

- **A-1** `services/agent` follows the conventions in `docs/specs/README.md` and the layout of `services/listing`: uses `libs/common`, owns schema `agent` with its own migrations, has `GET /healthz`, its own CI test job and `contracts/openapi/agent.json` with the same `--check` step listing-service has.
- **A-2** Every Bedrock call in this service goes through one client module. Later specs add model calls to the same module, so retries and tracing live in one place.

**Embeddings (R-3)**

- **R-3.a** Model `amazon.titan-embed-text-v2:0`, 1024 dimensions, normalised. The same model embeds stored text and queries. Model id and dimension are settings.
- **R-3.b** The model id and dimension the corpus was embedded with are stored in the database, written when the first chunk is stored. Every write and every search refuses with `409 embedding_model_mismatch` when the settings differ from the stored pair.
- **R-3.c** A command re-embeds every chunk with the configured model and then updates the stored pair. It can be stopped and re-run; it skips chunks already done. This is how spec 013 compares Titan v2 with Cohere Embed v4 (both at 1024 dimensions, so the column does not change).
- **R-3.d** A chunk whose embedded text is unchanged is never embedded again (see the per-kind rules below).

**Document chunks (R-1, R-2)**

- **R-2.a** A document arrives as its type, issue date, issuer and an ordered list of pages, each a page number and its text. Pages are cut in order; a page over the limit of 400 tokens is split at paragraph or line breaks into pieces under the limit. A chunk never spans two pages.
- **R-2.b** The text that is embedded and full-text indexed is a one-line prefix (document type, issue date, issuer; a missing date or issuer is left out) followed by the piece. The piece itself is stored separately and unchanged, character for character, because spec 008 checks quotes against it (Q-3).
- **R-2.c** `vehicle_licence` is refused with `422 document_type_not_chunked`: its fields are facts, not chunks. Empty and whitespace-only pages produce no chunk.
- **R-2.d** Storing a document replaces all of that document's chunks in one transaction. Pieces whose embedded text already exists for that document keep their row and embedding; only new pieces are embedded. Storing the same document twice makes no Bedrock call the second time.
- **R-2.e** Deleting a document's chunks removes them all; deleting a document that has none is not an error.
- **R-2.f** Text arrives already cleaned of personal details (D-13 belongs to document reading, 006). This service stores what it is given.

**Listing card (R-5, storage only)**

- **R-5.a** One card chunk per listing. Storing a card replaces the previous one; an identical text makes no Bedrock call.

**Per-model statistics (R-1, G-13, should)**

- **G-13.b** Given a model key (`make_code`, `model_code`, `year`), agent-service reads the row from listing-service `GET /internal/v1/registry/model-stats`, renders it by a fixed template into one short text carrying every number in the row, in Hebrew and in English, and stores one chunk for that key. No model call.
- **G-13.c** `404 no_stats` from listing-service removes the chunk for that key if one exists and reports `stored: false`. It is not an error.
- **G-13.d** A refresh route does the same for every model key that has a chunk. The worker calls it after a registry load (wired in a later spec).

**Retrieval (R-4, Q-7)**

- **R-4.a** Listing search takes a query text, a listing id (required), an optional model key, `top_k` (default 8, max 20) and a mode.
- **Q-7.a** The candidates of a listing search are exactly: document chunks carrying that listing id, plus, when a model key is given, the statistics chunk of that key. This is the `WHERE` clause of the query, applied before ranking, not a filter on results. Listing cards are never candidates here.
- **R-4.b** Card search takes a query text, a list of 1 to 200 listing ids, `top_k` (default 5, max 20) and a mode. The candidates are the card chunks of exactly those ids. listing-service applies the typed filters of Q-12 and passes the ids; blending with the trust rank is spec 008.
- **R-4.c** Mode `fused` (default): two rankings over the candidates, vector cosine similarity and Postgres full-text with the `simple` configuration, top 30 each, merged by reciprocal rank fusion with constant 60 in one SQL statement. Modes `vector` and `fulltext` return one ranking alone; spec 013 reports all three (R-8).
- **R-4.d** A listing search result carries: chunk id, kind, document id and page (null for statistics), the stored piece, the embedded text, the score, and the rank in each ranking (null when absent from it). A card search result carries the listing id, the score and both ranks.
- **R-4.e** A search with no candidates returns `200` with an empty list and makes no Bedrock call.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-2, NF-3 | A Bedrock call is retried 3 times with backoff on throttling and 5xx. Then the route returns `503 embedding_unavailable` with `Retry-After`, and nothing is half-written: a failed store leaves the previous chunks as they were |
| NF-6 | Every write route is safe to repeat (R-2.d, R-5.a, G-13.b) |
| Q-7 | Isolation is covered by a test that tries to pull another listing's text with its own words (AC-9) |
| Performance | Search answers within 300 ms (p95), not counting the embedding call, with 20,000 chunks. Measured by a script the Builder provides, run by hand; not a CI gate. A full-text index and indexes on the filter columns exist |
| Exact vector ranking | There is no approximate vector index (HNSW or IVFFlat). Every search is filtered to one listing's chunks, or to at most 200 cards, before ranking, so the vector ranking is an exact scan of a small candidate set. An approximate index applies the filter after its scan and can return fewer candidates than exist, or none, without any error. If a later spec ever ranks an unfiltered corpus, it adds the index and its recall test then |
| NF-17, cost | No model call other than embeddings. One embedding call per new chunk and one per search |
| NF-29, NF-20 | Each embedding call is traced in Langfuse with model, latency, token count, and the listing id or document id when there is one. The re-embed command traces one summary, not one trace per chunk. Langfuse keys come from settings; tracing that is unconfigured or failing never fails a request |
| NF-22 | Bedrock is called with the environment's AWS credentials. No keys |
| NF-23 | Every route in this spec is under `/internal/v1` |
| NF-34 | Tests mock Bedrock and the listing-service call. The embedder is replaceable by a deterministic fake so retrieval tests run on real Postgres with pgvector. No test calls AWS |
| NF-41 | The migration runs `CREATE EXTENSION IF NOT EXISTS vector`. Where the service's database role may not create extensions (Tomer's local Postgres, the instance), a superuser creates it once per database beforehand; the service README gives the command. Spec 011 does the same on the instance |
| NF-1, NF-30, NF-31, NF-32, NF-35 | As in 001 |

## 4. Interfaces

All under `/internal/v1`. This spec adds no public route and changes no other service.

| Method and path | Body | Success | Error codes |
|---|---|---|---|
| `PUT /chunks/documents/{document_id}` | `{listing_id, document_type, issue_date?, issuer?, pages: [{page, text}]}` | `200 {chunks, embedded}`: chunks now stored, and how many were embedded by this call | `422 validation_error`, `422 document_type_not_chunked`, `409 embedding_model_mismatch`, `503 embedding_unavailable` |
| `DELETE /chunks/documents/{document_id}` | | `204` | |
| `PUT /chunks/listing-cards/{listing_id}` | `{text}` | `200 {embedded: bool}` | `422`, `409`, `503` as above |
| `PUT /chunks/model-stats` | `{make_code, model_code, year}` | `200 {stored: bool, embedded: bool}` | `422`, `409`, `503` as above, `503 registry_unavailable` |
| `POST /chunks/model-stats/refresh` | | `200 {refreshed, removed}` | `409`, `503` as above |
| `POST /retrieval/search` | `{query, listing_id, model?: {make_code, model_code, year}, top_k?, mode?}` | `200 {results: [...]}` (R-4.d) | `422`, `409`, `503 embedding_unavailable` |
| `POST /retrieval/listing-cards` | `{query, listing_ids, top_k?, mode?}` | `200 {results: [...]}` (R-4.d) | `422`, `409`, `503 embedding_unavailable` |

`document_type` is one of `claims_report`, `lien_report`, `inspection_report`, `garage_invoice`, `odometer_photo`, `other`, `vehicle_licence` (D-4); the last is refused (R-2.c). `mode` is `fused`, `vector` or `fulltext`. The types of `make_code` and `model_code` follow the listing-service contract in `contracts/openapi/listing.json`.

### Tables, schema `agent`

| Table | Columns |
|---|---|
| `chunks` | `id`; `kind` (`document`, `listing_card`, `model_stats`); `listing_id` (null for `model_stats`); `document_id` and `page` (document chunks only); `position` (order within the document); `make_code`, `model_code`, `year` (`model_stats` only); `text` (the piece as received); `embedded_text` (prefix and piece); `embedding` `vector(1024)`; a full-text column over `embedded_text`, `simple` configuration; `embedding_model_id` (the model that produced this row's vector, so `reembed` knows which rows are done); `created_at` |
| `corpus_embedding` | one row: `model_id`, `dimension`, `updated_at` |

Constraints: one `listing_card` row per listing; one `model_stats` row per model key; a `document` row always has a listing id and a document id; a `model_stats` row never has a listing id.

### Settings

`EMBEDDING_MODEL_ID` (default `amazon.titan-embed-text-v2:0`), `EMBEDDING_DIMENSION` (default 1024), `AWS_REGION`, `LISTING_SERVICE_URL`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_HOST` (all three optional), and the database URL as in listing-service. `.env.example` lists them.

### Commands

`reembed` (R-3.c). Named and invoked like the existing listing-service commands.

## 5. Acceptance criteria

1. **AC-1** `GET /healthz` returns `200`; `contracts/openapi/agent.json` matches the code and CI fails when it does not; an unknown route returns problem+json with `not_found`.
2. **AC-2** A two-page document, one page under the limit and one about three times over it, is stored as chunks that each stay under the limit, keep their page number and order, and never mix text of two pages. Joining the stored pieces of a page gives back the page text apart from the whitespace at the cuts.
3. **AC-3** Each chunk's `embedded_text` starts with the prefix carrying type, issue date and issuer; with no issue date and no issuer the prefix carries the type alone. `text` holds the piece with no prefix.
4. **AC-4** `PUT` of the same document twice: the second call reports `embedded: 0` and the fake embedder was not called. `PUT` with one page changed embeds only the pieces of that page and leaves no piece of the old page behind.
5. **AC-5** `vehicle_licence` returns `422 document_type_not_chunked` and stores nothing. A document whose pages are all blank stores zero chunks and returns `200`.
6. **AC-6** `DELETE` removes a document's chunks and nothing else; a second `DELETE` returns `204`.
7. **AC-7** `PUT /chunks/listing-cards/{id}` twice with different texts leaves one card with the second text; a third call with the same text makes no embedding call.
8. **AC-8** Listing search returns only document chunks of the named listing, plus the statistics chunk when a model key is given and exists. Without a model key no statistics chunk is returned. A listing card is never returned.
9. **AC-9** Isolation (Q-7): listings A and B hold documents of the same model. A search naming A with B's chunk text as the query, word for word, returns no chunk of B, in all three modes and at `top_k` 20. The test asserts on the SQL filter's effect with a fake embedder that would otherwise rank B's chunk first.
10. **AC-10** Fusion: with a fixture where chunk X is first by vector only, chunk Y first by full-text only and chunk Z second in both, mode `fused` returns Z above X and Y and all three appear; modes `vector` and `fulltext` return their single ranking, with the other rank null.
11. **AC-11** A Hebrew query finds a Hebrew chunk by full-text alone on an exact word (the `simple` configuration, no stemming), with the fake embedder giving it the worst vector rank.
12. **AC-12** Card search over ids `[A, B, C]` returns only those listings, at most `top_k`, and never a listing outside the list even when its card is the closest. An empty candidate set returns an empty list and makes no embedding call (also for listing search).
13. **AC-13** `PUT /chunks/model-stats` with listing-service mocked to return a row stores one chunk whose text contains every number of the row, in Hebrew and English; a second call with the same row makes no embedding call; with a changed row the chunk is replaced. Mocked `404 no_stats` removes the chunk and returns `stored: false`. Listing-service unreachable returns `503 registry_unavailable` and leaves the chunk as it was.
14. **AC-14** `POST /chunks/model-stats/refresh` with two stored keys, one now changed and one now `no_stats`, returns `refreshed: 1, removed: 1`.
15. **AC-15** With `EMBEDDING_MODEL_ID` changed after chunks are stored, a search and each write return `409 embedding_model_mismatch`. After `reembed` runs, every chunk has a new embedding, the stored pair matches the settings, and search works. `reembed` interrupted halfway and run again finishes without embedding a chunk twice.
16. **AC-16** Bedrock throttling twice then succeeding: the request succeeds. Bedrock failing on every attempt: `503 embedding_unavailable` as problem+json with `Retry-After`, and a document that had chunks before the failed `PUT` still has exactly those.
17. **AC-17** With Langfuse unconfigured, and with Langfuse raising on every call, AC-4 and AC-8 still pass. With Langfuse mocked, a document store produces one trace per embedding call carrying the document id and listing id.
18. **AC-18** The migration applies on an empty database that has the `vector` extension, creates the full-text index and the filter indexes, creates no approximate vector index, and downgrades cleanly.
19. **AC-19** Exact ranking under the filter: with 5 chunks on listing A and 300 chunks on other listings that are all closer to the query vector, a listing search for A in mode `vector` at `top_k` 20 returns all 5 of A's chunks. The same for card search over 3 ids among 300 closer cards.

## 6. Out of scope

Reading documents, classifying them, extracting fields and removing personal details (006). Rendering the listing card and deciding when cards and statistics are stored or refreshed (006, worker). Any model call that generates text; the assistant, its tools, the quote check and the trust-rank blend (008). Seller replies as retrievable text (Q-9, with 008). Trigram matching (R-10) and the labeled sets, recall numbers and the Titan against Cohere comparison (013). Running against real Bedrock, and the instance (011).

## 7. Left to the Builder

How tokens are counted for the 400 limit (an approximation is fine; say which in the service README and keep it on the safe side for Hebrew). The wording of the prefix and of the statistics template. The full-text and filter index definitions. How unchanged text is detected. Whether embedding calls for one document run one by one or concurrently. The shape of the manual performance script.
