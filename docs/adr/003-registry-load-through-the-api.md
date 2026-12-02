# ADR 003: the registry loads through the data.gov.il API, in CSV pages

**Status:** accepted, 2 Dec 2026. Decided by the Architect after the Builder's escalation on spec 014 (G-14.b).

## Context

Spec 014 had the loader download each dataset's bulk CSV file and `COPY` it into staging (G-4). On day one the access check showed that data.gov.il refuses those files to our client:

```mermaid
flowchart LR
    L[registry loader<br/>User-Agent: registry-loader/1.0] -->|bulk file URL| CDN[CloudFront in front of data.gov.il]
    L -->|/datastore/dump/id| CDN
    L -->|/api/3/action/datastore_search| CDN
    CDN -->|403| X1[bulk file]
    CDN -->|403| X2[datastore dump]
    CDN -->|200| API[datastore API]
```

Measured from Tomer's PC in Israel, 2 Dec 2026:

| Request | Honest client name | Full browser User-Agent |
|---|---|---|
| Bulk file (`resource_show` url) | 403 | 200 |
| `/datastore/dump/<id>` | 403 | not tried |
| `datastore_search`, one row | 200 | 200 |
| `datastore_search`, `limit=32000`, `offset=3000000`, `records_format=csv`, vehicles | 200, 9.7 MB in 2.3 s | not tried |

The filter looks only at the client name. The API, which is the site's documented interface for programs, is open to a client that says what it is.

## Options

| Option | Result |
|---|---|
| Send a browser User-Agent and keep the bulk files | Works today. The loader would claim to be a browser to get past the site's filter; an engineer reading the code sees that at once, and the site can close it any night |
| Ask data.gov.il to allow our client | The right long-term answer, but no reply can be counted on before 12 Dec |
| Page through `datastore_search` with `records_format=csv` | About 520 requests of 32,000 rows for all datasets (16.7 million rows), roughly 20 to 25 minutes at the measured speed. Uses the documented interface under our own name. The loader still writes one local CSV per dataset and still loads it with `COPY` |

## Decision

The third option.

- The loader fetches each dataset with `datastore_search`: `limit=32000`, a rising `offset`, `sort=_id` so pages do not overlap or skip, `records_format=csv`, `include_total=false` after the first page. It appends each page to one local CSV file per dataset, with a header line built from the response's `fields`, then loads that file with `COPY` exactly as before.
- One request at a time, no parallel requests to the site. A failed page is retried three times with a pause; a dataset that still fails leaves the old table in place (G-5 is unchanged).
- The row count check uses `total` from the first page: the file must hold that many rows or the dataset fails. By default the API estimates `total` on large tables (`total_was_estimated: true`); the first request sends `total_estimation_threshold=100000000`, which returns the exact count. A total that still comes back estimated fails the dataset.
- The client name stays honest: `registry-loader/1.0`. No browser User-Agent anywhere.
- No user request ever calls data.gov.il. That half of G-4 is unchanged.

## Consequences

- G-4 in `docs/requirements.md` and G-4.a, G-14 in spec 014 are reworded: "bulk files" becomes "the datastore API in pages".
- The response is UTF-8 JSON holding CSV text, so the open question about the files' encoding and delimiter is gone.
- A load is about 520 requests a night. If the site starts limiting them, the fallback is the allow-list request, which Tomer can send at any time.
- **Still unknown:** whether the API answers from the EC2 instance in us-east-1. If it does not, the load runs on a machine in Israel and the instance restores a database dump from S3; that would be its own ADR.
