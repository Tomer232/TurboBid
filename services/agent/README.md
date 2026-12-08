# agent-service

Document chunks, listing cards and per-model statistics, embedded with Titan Embed v2 and searched by fused vector and full-text retrieval (spec 004). Reading uploaded documents with Claude on Bedrock (spec 006b). All routes are under `/internal/v1`; the contract is `contracts/openapi/agent.json`.

```sh
make migrate-agent   # alembic upgrade head for schema `agent`
make run-agent       # http://localhost:8002
make test-agent      # pytest against real Postgres with pgvector
make reembed         # re-embed every chunk after EMBEDDING_MODEL_ID changes (R-3.c)
```

Settings: `services/agent/.env.example`.

## Answering a question (spec 008b)

`POST /internal/v1/answers` is called by listing-service with one question and the listing context a buyer may see. A LangGraph graph (`assistant.py`) loops a model node and a tool node: the model may call `get_facts`, `search_chunks` (004's listing search, pinned in code to this listing and its model key) and `ask_seller` for at most 5 steps; after that one more call with `tool_choice` `none` gives the final answer. Every call has the answer JSON schema as structured output and the same Sonnet 5.5 limits as document reading (no sampling parameters, no `thinking` field, no forced tool). Tool output reaches the model inside `<tool_data>`, which the prompt (`prompts/assistant.md`) declares to be data.

Every source a tool returns gets a code-made id (`fact:`, `badge:`, `statement:`, `chunk:`) and the exact text its quotes are checked against (`answer_sources.py`): facts and badge reasons are rendered by a fixed template, a seller statement is the reply itself, a chunk is its text cut to 1,200 characters. `quote_check.py` keeps a citation only when its source was returned in this run and its quote, after NFC and whitespace normalisation and nothing else, is inside that text; a sentence with no citation left is dropped, and an answer with no sentence left becomes `not_provided`. Nothing about the question is stored here.

## Find me a car (spec 015a)

`POST /internal/v1/find/filters` takes a visitor's words and makes one model call on `FIND_MODEL_ID` (else the answer model) whose structured output is the F-1 filter set plus `query` and `language`. The model sees only the text, inside `<request>`, which the prompt (`prompts/find_filters.md`) declares to be data. Structured outputs cannot hold numeric bounds, so `find_filters.py` checks every field against `FindFilters`: a bad value is dropped, logged and returned in `dropped`; a reply with no usable `query` or `language` is `502 find_model_invalid`. listing-service runs the filters; nothing is stored here.

## Listing text (spec 021a)

`POST /internal/v1/listing-texts` takes the lookup's car card (without plate, VIN and owners, which it refuses), the typed mileage and today's date, and makes one model call on `LISTING_TEXT_MODEL_ID` (else the document model) whose structured output is the title and description in Hebrew and English. The house rules are the system prompt (`prompts/listing_text.md`); the facts go in the user message inside `<facts>`, as JSON, with the age band (`new`, `mid`, `older`) computed in `listing_text.py` from the first registration. Card fields the text must not use (the registry's mileage, recalls, the list price) are dropped before the call. The reply is checked in code: lengths, no emoji, `!`, currency sign or 7-digit run, and every number of 4 or more digits must appear in the facts the model saw. A reply that fails is asked for once more, with the reasons; a second failure is `502 listing_text_invalid`, a Bedrock error `503 model_unavailable`. Nothing is stored.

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

## How text is cut

A document page over 400 tokens is cut at paragraph breaks, then line breaks, then spaces, and only a single word longer than the limit is cut inside. Tokens are estimated as one per two bytes of UTF-8: a Hebrew letter (two bytes) counts as a whole token and English as one token per two characters, both above what the embedding tokenizer produces, so a piece within the estimate is within the real limit.

Each piece is stored as received (`text`) and embedded after a one-line prefix (`embedded_text`): the document type in English and Hebrew, the issue date and the issuer, separated by ` | `.

A chunk is embedded again only when its `embedded_text` changes: storing the same document, card or statistics row twice makes no Bedrock call.

## Reading a document (spec 006b)

`POST /internal/v1/documents/read` fetches one uploaded file from S3 and makes two model calls on `DOCUMENT_MODEL_ID` (three for an odometer photo): classify, then extract that type's fields with the exact quote and page of each. The calls use `InvokeModel` with the Anthropic Messages request format, not Converse: the Converse document block gives Claude only a PDF's extracted text, so a scan would arrive empty. The reply is held to a JSON schema with structured outputs (`output_config.format`); thinking stays adaptive with its depth set by `DOCUMENT_EFFORT` (default `low`), and no sampling parameters, `thinking` field or forced tool are sent, because Claude Sonnet 5.5 rejects them. A refused or cut-off reply counts as a misfit and is asked for once more. A PDF whose every page has at least 40 visible characters of text layer is sent as page texts; any other PDF goes whole as a base64 `document` block and a JPG or PNG as a base64 `image` block, and the model also returns a transcript of each page. A photo over 5 MB in base64 or 8000 px is scaled to a 2576 px long edge (JPEG) before it is sent; the file in S3 is never changed. The prompts are in `src/agent/prompts/`.

Validation is code (`field_validation.py`): plate, VIN, dates, counts, enums and the quote check. A field that fails stays with its value as returned and status `unverified`. A read document's page texts are stored as its chunks; any other outcome removes them.

Before they are stored, the owner's personal details are removed (spec 016 D-13, `personal_details.py`): every occurrence of each string the extract call listed in `personal_details` (names, ID numbers, addresses, phone numbers), then any Israeli ID number (nine digits that pass the check digit) and Israeli phone number the model missed. Each becomes `[הוסר]` on a mostly Hebrew page and `[removed]` otherwise. The listing's plate and the plate and VIN read from the document are never removed. The fields of the reading are not changed, and the list is neither stored nor returned. Chunks stored before this change are cleaned by reading their documents again.

Smoke test on real documents, by hand only and with Tomer's yes, because it costs model calls:

```sh
uv run --env-file .env python -m agent.read_folder <folder> [--plate 1234567]
```

It prints each file's reading and how long it took, and stores nothing. The folder is never committed.

## Search latency

There is no approximate vector index (HNSW, IVFFlat) on purpose. Every search is filtered first, to one listing's chunks or to at most 200 cards, and the vector ranking is an exact scan of that small set. An approximate index applies the filter after its own scan and can return fewer candidates than exist, or none, without an error. The full-text column has a GIN index and the filter columns have B-tree indexes.

`services/agent/scripts/measure_search.py` loads 20,000 chunks into the database in `DATABASE_URL`, times listing and card searches in every mode without the embedding call, prints p50 and p95, and deletes its rows. Run it by hand against a scratch database; it is not a CI gate.
