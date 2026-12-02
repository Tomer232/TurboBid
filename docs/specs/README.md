# Build plan

How `docs/requirements.md` is cut into buildable specs, in what order, and the conventions every spec shares. Each spec is one branch and one PR.

## Specs and order

```mermaid
flowchart LR
    S1[001 foundation +<br/>listing core] --> S2[002 bids +<br/>close rules]
    S2 --> S3[003 documents +<br/>outbox relay]
    S1 --> S4[004 corpus +<br/>retrieval]
    S1 --> S5[005 worker +<br/>auction close]
    S1 --> S7[007 pricing-service]
    S3 --> S6[006 checks +<br/>brief]
    S4 --> S6
    S5 --> S6
    S7 --> S6
    S6 --> S8[008 listing assistant]
    S5 --> S9[009 notifications]
    S6 --> S9
    S2 --> S10[010 web UI]
    S6 --> S10
    S8 --> S10
    S1 --> S11[011 AWS deploy + CD]
    S6 --> S12[012 mcp-server]
    S8 --> S13[013 RAG evaluation]
```

| # | Spec | Service | Requirements | Track |
|---|---|---|---|---|
| 001 | Foundation and listing core: repo layout, CI, users, sessions, listings, status machine | listing-service | U-1 to U-7, L-1, L-2, L-4 to L-10, L-13 | first, alone |
| 002 | Bids, reserve, close rules | listing-service | B-1 to B-10, B-12, NF-9 to NF-11, NF-14 | A |
| 003 | Document upload to S3, outbox relay to SQS | listing-service | D-1 to D-3, D-9, NF-7 | A, after 002 |
| 004 | Corpus: NHTSA ingestion (pre-load and on demand), embeddings, hybrid retrieval | agent-service | R-1 to R-5, R-8 to R-10, Q-7 | B |
| 005 | Worker: queue consumers, retries, auction close scheduling | worker | B-9, B-10, NF-6, NF-7, NF-10 | C |
| 006 | The three checks and the brief, in three parts that share `006-checks-overview.md`: 006a brief storage (listing-service), 006b check jobs (agent-service), 006c orchestration (worker) | three services | C-1 to C-15, D-4 to D-8, L-3, L-7, NF-2, NF-4, NF-5, NF-12, NF-17 | after A, B, C, D; the three parts in parallel |
| 007 | Fair-price model and service | pricing-service | P-1 to P-7, NF-15 | D |
| 008 | Listing assistant (LangGraph) and Q&A, in two parts: 008a listing-service, 008b agent-service | two services | Q-1 to Q-9, NF-3, NF-13, NF-18, NF-25 | after 006; parts in parallel |
| 009 | Email notifications through SNS, in two parts: 009a listing-service, 009b worker | two services | N-1 to N-8, Q-9 | after 006; parts in parallel |
| 010 | Web UI, in three slices (010a, 010b, 010c), following `docs/design/` | web | W-1 to W-8, B-6 to B-8, L-11 | 010a after 001 and 002; 010b after 006a; 010c after 008 |
| 011 | AWS resources, deploy, CD to EC2 | all | NF-22, NF-23, NF-27, NF-33, NF-36 | starts after 001 |
| 012 | MCP server | mcp-server | M-1 to M-4 | last |
| 013 | Labeled set and RAG evaluation | agent-service | R-6, R-7, NF-25 | after 008 |

After 001, four tracks run at the same time because each touches a different service: **A** listing-service (002 then 003), **B** agent-service (004), **C** worker (005), **D** pricing-service (007). Two specs on the same service never run in parallel: they would collide on that service's contract file.

011 starts right after 001 so that every later spec lands on a system that is already deployed. 012 is first to go if time runs short.

## Conventions for every spec

**Repo layout**

```
services/listing/     FastAPI app, its migrations, its tests
services/agent/
services/pricing/
services/worker/
services/mcp/
libs/common/          shared Python package: errors, logging, request id, session check, settings
web/                  Next.js
contracts/openapi/    <service>.json, generated from the code and committed
docs/
.github/workflows/
```

**Stack:** Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2, Alembic, pytest, ruff. Postgres 16 with pgvector.

**Database:** one Postgres database, one schema per owning service (`listing`, `agent`). A service reads and writes only its own schema; anything else goes through the owner's HTTP API. Each service runs its own migrations.

**HTTP**

- Public routes live under `/api/v1`. Routes for other services live under `/internal/v1` and are never exposed by the reverse proxy.
- Errors are RFC 9457 `application/problem+json` with `type`, `title`, `status`, `detail`, `code` and `request_id`. Validation errors add `errors: [{field, message}]`. The `code` values are listed in each spec and are part of the contract.
- Every request carries `X-Request-Id`; a service creates one if it is missing, logs it on every line, and passes it on to HTTP calls and queue messages.
- `GET /healthz` returns `200` when the service and its database are reachable.

**Identity:** listing-service issues the session. Other services verify it with the shared helper in `libs/common`; they never issue or change it.

**Values:** ids are UUIDs. Money is whole US dollars as an integer. Times are UTC, ISO 8601 in JSON, compared using server time only.

**Events:** a service that changes state and must announce it writes the event to its `outbox` table in the same transaction (ADR 001). It never calls SQS inside a request. One SQS queue carries all events; the message body is `{event_type, payload}` and `event_type` is also a message attribute. Delivery is at least once and unordered, so every handler must be safe to run twice.

**Approved libraries:** boto3, moto (tests), httpx, argon2-cffi, pypdf, pgvector, langfuse, langgraph, the official MCP Python SDK, one of LightGBM / CatBoost / XGBoost, scikit-learn, pandas. Infrastructure is Terraform. Anything else of similar weight needs the Architect's yes.

**Test data:** fixtures in tests may be small made-up rows. The real-data rule is about what the demo shows, not about unit tests.

**Tests:** external systems (Bedrock, S3, SQS, SNS, NHTSA) are mocked. Postgres is real, in a container, locally and in CI. Test names or docstrings carry the requirement or acceptance-criterion id they cover.

**Logs:** JSON, one line per event, with `service`, `request_id`, `level`, `message`. No passwords, session tokens or document text in logs.
