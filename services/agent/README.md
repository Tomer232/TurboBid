# agent-service

Document chunks, listing cards and per-model statistics, embedded with Titan Embed v2 and searched by fused vector and full-text retrieval (spec 004). Reading uploaded documents with Claude on Bedrock (spec 037a). All routes are under `/internal/v1`; the contract is `contracts/openapi/agent.json`.

```sh
make migrate-agent   # alembic upgrade head for schema `agent`
make run-agent       # http://localhost:8002
make test-agent      # pytest against real Postgres with pgvector
make reembed         # re-embed every chunk after EMBEDDING_MODEL_ID changes (R-3.c)
```

Settings: `services/agent/.env.example`.

## Answering a question (spec 008b)

`POST /internal/v1/answers` is called by listing-service with one question and the listing context a buyer may see. A LangGraph graph (`assistant.py`) loops a model node and a tool node: the model may call `get_facts`, `search_chunks` (004's listing search, pinned in code to this listing and its model key) and `ask_seller` for at most 5 steps; after that one more call with `tool_choice` `none` gives the final answer. Every call has the answer JSON schema as structured output and the same Sonnet 5.5 limits as document reading (no sampling parameters, no `thinking` field, no forced tool). Tool output reaches the model inside `<tool_data>`, which the prompt (`prompts/assistant.md`) declares to be data.

For a question not in Hebrew, each `search_chunks` call also searches in Hebrew (spec 008 QB-3a, `query_translation.py`): one call to `QUERY_TRANSLATION_MODEL_ID` (Claude Haiku 5.5, thinking off, at most 200 output tokens) gets only the search text and returns it in Hebrew, under the rules in `prompts/query_translation.md`. Both searches run over the same candidates, and their rankings are fused by reciprocal rank fusion (`fuse_rankings`, the constant 60 of 004) and cut to 8 chunks. A translation that fails, takes over 2 s or comes back empty leaves the original search alone and a warning in the log, never a `503`. It is traced as the generation `translate query` inside the `search_chunks` observation.

Every source a tool returns gets a code-made id (`fact:`, `badge:`, `statement:`, `chunk:`) and the exact text its quotes are checked against (`answer_sources.py`): facts and badge reasons are rendered by a fixed template, a seller statement is the reply itself, a chunk is its text cut to 1,200 characters. `quote_check.py` keeps a citation only when its source was returned in this run and its quote, after NFC and whitespace normalisation and nothing else, is inside that text; a sentence with no citation left is dropped, and an answer with no sentence left becomes `not_provided`. Nothing about the question is stored here.

## Find me a car (spec 015a)

`POST /internal/v1/find/filters` takes a visitor's words and makes one model call on `FIND_MODEL_ID` (else the answer model) whose structured output is the F-1 filter set plus `query` and `language`. The model sees only the text, inside `<request>`, which the prompt (`prompts/find_filters.md`) declares to be data. Structured outputs cannot hold numeric bounds, so `find_filters.py` checks every field against `FindFilters`: a bad value is dropped, logged and returned in `dropped`; a reply with no usable `query` or `language` is `502 find_model_invalid`. listing-service runs the filters; nothing is stored here.

## Listing text (spec 021a)

`POST /internal/v1/listing-texts` takes the lookup's car card (without plate, VIN and owners, which it refuses), the typed mileage and today's date, and makes one model call on `LISTING_TEXT_MODEL_ID` (else the document model) whose structured output is the title and description in Hebrew and English. The house rules are the system prompt (`prompts/listing_text.md`); the facts go in the user message inside `<facts>`, as JSON, with the age band (`new`, `mid`, `older`) computed in `listing_text.py` from the first registration. Card fields the text must not use (the registry's mileage, recalls, the list price) are dropped before the call. The reply is checked in code: lengths, no emoji, `!`, currency sign or 7-digit run, and every number of 4 or more digits must appear in the facts the model saw. A reply that fails is asked for once more, with the reasons; a second failure is `502 listing_text_invalid`, a Bedrock error `503 model_unavailable`. Nothing is stored.

## Translation (spec 040b)

`POST /internal/v1/translations` takes `{text, target}` (text up to 2,000 characters, target `he` or `en`) and makes one model call on `TRANSLATION_MODEL_ID` (else the document model). The rules are the system prompt (`prompts/translation.md`); the user message names the target language and holds the text inside `<text>`. The reply is structured output `{text}`. Bedrock failing, a refusal or an empty reply is `503 model_unavailable`. Traced as `translation` with the request id, the target and the text length. Nothing is stored.

## Sell in chat (spec 024a)

The find route also returns `intent`: `sell` sends the visitor to the seller's chat, and a missing or unknown value is `find`. `POST /internal/v1/sell/fields` reads the draft values one chat message states, and `POST /internal/v1/sell/plate-photo` reads the plate in a JPEG or PNG sent as the body (scaled as `image_scaling.py` scales a document photo). Both are one structured-output call on the find model (`sell.py`, `prompts/sell_fields.md`, `prompts/sell_plate_photo.md`); every value is checked in code, a plate becomes 7 or 8 digits or nothing, and no plate or image byte is logged.

## The `vector` extension (NF-41)

The migration runs `CREATE EXTENSION IF NOT EXISTS vector`. In the Docker Postgres and in CI the `turbobid` role is a superuser, so nothing else is needed. Where it is not (a local Postgres, the instance), a superuser creates the extension once per database before the first migration:

```sh
sudo -u postgres psql -d turbobid -c "CREATE EXTENSION IF NOT EXISTS vector"
```

The tests use the database named in `TEST_DATABASE_URL` with `_agent` added (`turbobid_test_agent` by default). They create it when it is missing but never drop it, so the extension stays. Create it once:

```sh
sudo -u postgres psql -c "CREATE DATABASE turbobid_test_agent OWNER turbobid"
sudo -u postgres psql -d turbobid_test_agent -c "CREATE EXTENSION IF NOT EXISTS vector"
```

## Reading a document (spec 037a)

`POST /internal/v1/documents/read` fetches one file from S3. Every PDF, JPEG and PNG is sent as a whole file to `DOCUMENT_MODEL_ID` through Bedrock `InvokeModel`. The call returns a display label and catalogue facts with a quote and page per fact. Odometer photos are read twice and require agreement. JPEGs and PNGs keep the existing image scaling.

The PDF text layer is used for quote verification when usable. Images and scans use a model transcript. If fewer than half the quotes match the PDF text layer, a separate call requests a transcript. A schema error gets one retry across the whole read.

The reader validates values and quotes in code, then drops fields with private values and redacts private spans from surviving quotes. File bytes, page text, transcripts and the extracted list of personal details stay out of storage and Langfuse. The trace records scrubbed fields, timing and token usage.

Verified facts form bilingual chunks for claims periods, service visits, inspection results, equipment and car notes. Embeddings keep the document type, issue date and issuer prefix and are reused when the chunk text and prefix match. Licence and odometer-photo evidence is available through facts. The migration deletes pre-catalogue document chunks.

The smoke command reads a local folder and reports timing and input and output tokens per file without storing readings. Run it by hand with Tomer's approval because it uses real Bedrock. Keep the folder outside the repository.

```sh
uv run --env-file .env python -m agent.read_folder <folder> [--plate 1234567]
```

## Search latency

There is no approximate vector index (HNSW, IVFFlat) on purpose. Every search is filtered first, to one listing's chunks or to at most 200 cards, and the vector ranking is an exact scan of that small set. An approximate index applies the filter after its own scan and can return fewer candidates than exist, or none, without an error. The full-text column has a GIN index and the filter columns have B-tree indexes.

`services/agent/scripts/measure_search.py` loads 20,000 chunks into the database in `DATABASE_URL`, times listing and card searches in every mode without the embedding call, prints p50 and p95, and deletes its rows. Run it by hand against a scratch database; it is not a CI gate.
