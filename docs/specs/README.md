# Build plan

How `docs/requirements.md` is cut into buildable specs, in what order, and the conventions every spec shares. Each spec is one branch and one PR.

## Specs and order

```mermaid
flowchart LR
    S1[001 foundation +<br/>listing core] --> S2[002 bids +<br/>auction close]
    S1 --> S3[003 documents +<br/>event relay]
    S1 --> S4[004 corpus +<br/>retrieval]
    S3 --> S5[005 checks +<br/>brief]
    S4 --> S5
    S4 --> S6[006 listing assistant]
    S5 --> S6
    S7[007 pricing-service] --> S5
    S2 --> S8[008 notifications]
    S5 --> S8
    S1 --> S9[009 web UI]
    S2 --> S9
    S5 --> S9
    S6 --> S9
    S1 --> S10[010 AWS deploy + CD]
    S5 --> S11[011 mcp-server]
    S6 --> S12[012 RAG evaluation]
```

| # | Spec | Service | Requirements | Can run in parallel with |
|---|---|---|---|---|
| 001 | Foundation and listing core: repo layout, CI, users, sessions, listings, status machine | listing-service | U-1 to U-7, L-1, L-2, L-4 to L-10, L-13 | |
| 002 | Bids, reserve, auction close | listing-service, worker | B-1 to B-10, B-12, NF-9 to NF-11 | 003, 004, 007 |
| 003 | Document upload to S3, outbox relay to SQS, DLQ | listing-service, worker | D-1 to D-3, D-9, NF-6, NF-7 | 002, 004, 007 |
| 004 | Corpus: NHTSA ingestion (pre-load and on demand), embeddings, hybrid retrieval | agent-service | R-1 to R-5, R-8 to R-10, Q-7 | 002, 003, 007 |
| 005 | The three checks and the brief | worker, agent-service, listing-service | C-1 to C-15, D-4 to D-8, L-3, L-7, NF-2, NF-4, NF-5, NF-12, NF-17 | |
| 006 | Listing assistant (LangGraph) and Q&A | agent-service, listing-service | Q-1 to Q-9, NF-3, NF-13, NF-18, NF-25 | 008 |
| 007 | Fair-price model and service | pricing-service | P-1 to P-7, NF-15 | 002, 003, 004 |
| 008 | Email notifications through SNS | worker, listing-service | N-1 to N-8 | 006 |
| 009 | Web UI | web | W-1 to W-8, B-6 to B-8, L-11 | built in slices after 001, 002, 005, 006 |
| 010 | AWS resources, deploy, CD to EC2 | all | NF-22, NF-23, NF-27, NF-33, NF-36 | starts after 001 |
| 011 | MCP server | mcp-server | M-1 to M-4 | |
| 012 | Labeled set and RAG evaluation | agent-service | R-6, R-7, NF-25 | |

010 starts right after 001 so that every later spec lands on a system that is already deployed. 011 is first to go if time runs short.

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

**Events:** a service that changes state and must announce it writes the event to its `outbox` table in the same transaction (ADR 001). It never calls SQS inside a request.

**Tests:** external systems (Bedrock, S3, SQS, SNS, NHTSA) are mocked. Postgres is real, in a container, locally and in CI. Test names or docstrings carry the requirement or acceptance-criterion id they cover.

**Logs:** JSON, one line per event, with `service`, `request_id`, `level`, `message`. No passwords, session tokens or document text in logs.
