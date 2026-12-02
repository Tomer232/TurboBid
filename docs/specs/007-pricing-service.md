# Spec 007: fair-price model and service

## 1. Goal

Train a model that gives a price range for a used car with a measured coverage guarantee, and serve it from pricing-service. This is the machine-learning piece of the project: the range must be honest about its own uncertainty and say "no estimate" when the car is outside what the model knows.

Implements `docs/spec.md` section 8 ("Fair-price range") and requirements P-1 to P-7.

```mermaid
flowchart LR
    subgraph Offline, run by hand
        D[Craigslist used-cars dataset] --> CL[clean + canonical model names]
        CL --> SP{{split by car:<br/>train 70 · calibrate 15 · test 15}}
        SP -->|train| QM[three boosted models:<br/>10th, 50th, 90th percentile]
        SP -->|calibrate| CF[conformal correction:<br/>widen until 80% are covered]
        SP -->|test| EV[metrics + model card]
        QM --> ART[artifact] 
        CF --> ART
    end
    ART --> S3[(S3)] --> SVC[pricing-service]
    A([agent-service]) -->|make, model, year, mileage| SVC -->|low, point, high<br/>or no estimate + reason| A
```

## 2. Functional requirements

**Data**

- **DT-1** Source: the Craigslist used-cars dataset on Zenodo, CC BY 4.0. The Builder records the exact record, its DOI and the collection period in the model card. If the record cannot be found, or its licence is not CC BY 4.0, stop and ask.
- **DT-2** Features: make, model, year, mileage. Target: asking price in USD. Nothing else from the listing is used, because a TurboBid listing has nothing else.
- **DT-3** Cleaning rules, each one counted in the model card (rows before and after): drop rows missing any feature or the price; price outside 500 to 150,000; mileage outside 0 to 300,000; year outside 1990 to the dataset's last year; exact duplicates.
- **DT-4** Canonical model names. The dataset's model text is free-form ("camry le", "f-150 xlt 4x4"). Training maps each row to a canonical make and model from NHTSA's vPIC model list, matching ignoring case, spaces and punctuation and preferring the longest model name that matches. Rows that match nothing are dropped and their share is reported. The same normalisation function is used at request time.
- **DT-5** Split 70 / 15 / 15 into train, calibration and test with a fixed seed. Rows with the same VIN stay in one split.

**Model (P-2)**

- **M-1** Gradient-boosted trees predicting the 10th, 50th and 90th percentile of log price.
- **M-2** Conformalized quantile regression: on the calibration split, compute how far actual prices fall outside the predicted 10th to 90th band, and widen the band by the amount that makes 80% of calibration cars fall inside. The served range is the widened band.
- **M-3** Predicted price never rises with mileage, all else equal. This is a constraint on the models, not a hope.
- **M-4** The served values satisfy low ≤ point ≤ high, are rounded to the nearest 100, and low is at least 100.
- **M-5** Training is one command, reproducible from the dataset file and the seed: same inputs give the same metrics.

**Knowing its limits (P-3)**

- **K-1** The service returns no range, with a reason, when:

  | Reason | Condition |
  |---|---|
  | `unknown_model` | The canonical make and model had fewer than 30 training rows, or did not resolve |
  | `year_out_of_range` | Year outside the years seen in training for that model, widened by one year each side |
  | `mileage_out_of_range` | Mileage above 300,000 |

**Service (P-1, P-6)**

- **S-1** `services/pricing` follows `docs/specs/README.md`: `libs/common`, health route, own CI job, `contracts/openapi/pricing.json`. It has no database.
- **S-2** The artifact (three models, the conformal correction, the canonical-name table, per-model year ranges and row counts, version, data period) is loaded once at startup from a location in settings: a local path or an S3 URI.
- **S-3** If the artifact cannot be loaded, the service starts, reports unhealthy, and answers price requests with `503 model_unavailable`.
- **S-4** The response carries `model_version` and `data_period`, so the brief can state where the range comes from (P-4).

**Evidence (P-5, P-7)**

- **E-1** Training writes `docs/model-card-pricing.md` and a `metrics.json`: data source and period, cleaning counts, share of rows dropped by name matching, features, model settings, and on the test split: median absolute error, median absolute percentage error, coverage of the range, average range width as a share of the point estimate.
- **E-2** The model card reports coverage separately for at least three price bands and three age bands, and says plainly that the 80% guarantee holds on average, not within every band.
- **E-3** The model card compares against a baseline: the median price of the same make, model and year in the training split.
- **E-4** The README credits the dataset and its licence.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-15 | A price request answers within 300 ms (p95). Measured by a small script, reported in the model card |
| Quality gates | Test-split coverage between 0.77 and 0.83. Median absolute error better than the baseline's (E-3). Training fails loudly if either gate is missed |
| NF-22 | The dataset and the artifact are never committed. `.gitignore` covers them |
| NF-34 | Service tests run on a tiny artifact trained inside the test run from a small fixture file; they need no network and no real dataset |
| NF-1, NF-31, NF-35 | As in 001 |

## 4. Interfaces

Under `/internal/v1`; no public route.

| Method and path | Body | Success | Error codes |
|---|---|---|---|
| `POST /price-range` | `{make, model, year, mileage}` | `200` (below) | `422 validation_error`, `503 model_unavailable` |

```
200, estimate:      {"available": true, "low": 14200, "point": 16500, "high": 19100,
                     "coverage": 0.8, "model_version": "...", "data_period": "..."}
200, no estimate:   {"available": false, "reason": "unknown_model",
                     "model_version": "...", "data_period": "..."}
```

"No estimate" is a normal answer, not an error.

## 5. Acceptance criteria

Run on the fixture artifact unless stated.

1. **AC-1** A known make, model, year and mileage returns `available: true` with low ≤ point ≤ high, all multiples of 100.
2. **AC-2** Raising only the mileage across a grid of values never raises `point`, `low` or `high`.
3. **AC-3** "F-150", "f150" and "F 150 XLT" resolve to the same canonical model and get the same answer.
4. **AC-4** A model with fewer than 30 training rows returns `unknown_model`; an unknown make returns `unknown_model`.
5. **AC-5** A year outside the model's widened training range returns `year_out_of_range`; mileage 300,001 returns `mileage_out_of_range`.
6. **AC-6** Missing or non-numeric fields return `422 validation_error` as problem+json.
7. **AC-7** With no artifact at the configured location, health is unhealthy and `POST /price-range` returns `503 model_unavailable`.
8. **AC-8** The conformal step, tested alone on made-up numbers: given predicted bands and actual values where 60% fall inside, the widened bands cover at least 80% of that same set.
9. **AC-9** The split never puts the same VIN in two splits.
10. **AC-10** Name canonicalisation prefers the longest match: text containing "grand cherokee" maps to Grand Cherokee, not Cherokee.
11. **AC-11** Training on the fixture file twice with the same seed gives identical `metrics.json`.
12. **AC-12** Training exits with an error when coverage is outside the gate (forced in a test by a tiny calibration set).
13. **AC-13** Every response carries `model_version` and `data_period`.
14. **AC-14** On the real dataset (run by hand, results committed in the model card): both quality gates pass, and the card contains every item in E-1 to E-3.

## 6. Out of scope

Showing the range on the brief (006) and in the UI (010), inflation adjustment (decided against, OQ-7), features beyond the four, retraining on a schedule, uploading the artifact to S3 in production (011).

## 7. Left to the Builder

Which boosting library (from the approved list), hyperparameters and how they are chosen, the artifact's file format, how the fixture file is built.

## 8. Needs a person

The Builder's environment may not be able to download the dataset. Tomer, or the EC2 instance, runs the documented download and training commands once; the Builder then writes the real numbers into the model card from `metrics.json`. AC-14 stays open until that run happens.
