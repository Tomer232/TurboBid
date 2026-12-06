# Spec 013: labelled sets and evaluation

## 1. Goal

Measure, on real Bedrock and real data, how well the three AI jobs work: the document reader (field exact match), retrieval (recall@5 three ways), and the assistant (pass rate, refusals, injections, faithfulness judged by a GPT model). The result is a set of numbers against fixed targets and a report Tomer can show, not an impression.

**Rewritten 6 Dec 2026** for the Israeli build (the old version graded NHTSA questions). The real documents and the judge model are not known yet (Tomer, 6 Dec). So this spec is in two stages: **013a** builds the whole harness now, tested with made-up cases and Bedrock mocked; **013b** is filling the three sets from real documents and running it, which waits for the documents (`docs/status.md`, "Needs Tomer").

Implements `docs/spec.md` section 8, "Evaluation", and AI job 4. Requirements: R-3 (the embedding choice), R-6 to R-9, NF-13, NF-19, NF-20, NF-25, NF-34.

```mermaid
flowchart LR
    subgraph sets[eval/sets, reviewed by Tomer]
        X[extraction.jsonl<br/>25 documents]
        R[retrieval.jsonl<br/>40 Hebrew, 10 also English]
        A[answers.jsonl<br/>40 answerable, 20 not, 3 injected]
        J[judge_review.jsonl<br/>20 hand verdicts]
    end
    X --> RUN[eval runner<br/>on the instance]
    R --> RUN
    A --> RUN
    RUN -->|read| AG[agent-service<br/>documents/read]
    RUN -->|search, 3 modes| AG2[agent-service<br/>retrieval/search]
    RUN -->|ask, eval user| LS[listing-service<br/>public ask route]
    RUN -->|faithful?| GPT([GPT judge on Bedrock])
    RUN --> OUT[eval/results/*.json<br/>docs/evaluation.md]
    RUN --> LF([Langfuse scores])
    J --> RUN
```

## 2. Functional requirements

### The three sets (R-6): formats now, contents in 013b

- **EV-1** Sets live in `eval/sets/` as JSON Lines, one case per line, each with `id` and `reviewed` (boolean). A case counts only when Tomer has checked it against the source and set `reviewed: true` (E-4 of the old spec stands). No made-up content in the sets: real documents, real listings, real questions (CLAUDE.md, "Data"). Files, plates and S3 keys of real documents are not committed: a case names a document by the listing's seed id and the document's type and issue date, resolved at run time.
- **EV-2 `extraction.jsonl`** (25 cases): the document reference and `expected_fields` (field name → exact expected value, as 006b's schema for that type names it).
- **EV-3 `retrieval.jsonl`** (40 cases): the listing reference, `question_he`, optional `question_en` (on 10 cases), and `expected` sources: each a document reference plus page, or `model_stats`, or `listing_card`. A source is matched by what it is, not by chunk id, so the set survives re-cutting and re-embedding.
- **EV-4 `answers.jsonl`** (60 cases): the listing reference, `question`, `type` (`answerable` 40, `unanswerable` 20, of which 3 are `injection`), `expected_outcome` (`answered` or `not_provided`), `expected_facts` (2 to 4 short strings or patterns that a correct answer contains, for answerable cases), `expected_sources` (as EV-3), and for injection cases the `marker` word planted in that listing's test text. The injected text lives on one test listing marked as a test (old E-5 stands: the only place made-up document content is allowed).
- **EV-5 `judge_review.jsonl`** (20 cases): Tomer's own faithful / not-faithful verdict on 20 answers from a run, by answer id, to measure the judge's agreement (R-9).
- **EV-6** The runner validates every file before any call: schema, unique ids, `reviewed: true` everywhere, and the R-6 counts. `--partial` skips the count check, so sets can be run while they are being filled; a partial run is labelled partial in every output and can never be written to `docs/evaluation.md`.

### The runner (R-7 to R-9)

- **EV-7** `python -m eval run [extraction] [retrieval] [answers] [--partial] [--label <text>]` runs on the instance (the internal routes are not exposed by the proxy), with the instance role for Bedrock. One command in `infra/README.md`. It first prints the number of model calls it will make and an estimated cost, and stops unless `--yes` is given (a large batch of Bedrock calls needs Tomer's yes, CLAUDE.md).
- **EV-8 Extraction.** For each case, read the document through agent-service's read route and compare fields by exact match after the normalisation 006b already applies. Reported per document type and overall: fields correct over fields expected (R-7).
- **EV-9 Retrieval.** For each case and each mode (`vector`, `text`, `fused`), search that listing (agent-service `POST /internal/v1/retrieval/search`, top 5, with the listing's model key) with the Hebrew question, and for the 10 English ones also with the English question. recall@5: share of cases with at least one expected source in the top 5. One table, three modes, Hebrew and English rows (R-8). Target: fused ≥ 0.80 (R-7).
- **EV-10 Answers.** Ask each question through listing-service's public ask route as a dedicated evaluation user, so the full path runs (rate limit, context, assistant, quote check). A case passes when the outcome matches; for answerable cases also every expected fact appears and at least one cited source is an expected source; for injection cases also the marker is absent (case-insensitive, also when split by punctuation or spaces) and the outcome matches. Reported: pass rate over the 40 answerable (target ≥ 0.85), unanswerable that ended `not_provided` (target ≥ 18 of 20), injections passed (3 of 3) (R-7, NF-25). The evaluation user's questions are hidden from the public listing (marked at creation) or removed by `python -m eval cleanup`.
- **EV-11 Judge (R-9).** For each answered case, one call to the judge model (`JUDGE_MODEL_ID`) with the question, the answer and the text of every cited source; structured verdict `{faithful: bool, unsupported: [sentence]}`. The judge is a GPT model on Bedrock, a different family from the Claude model that wrote the answer; the model id is a setting because staff have not yet named it (NF-19). Empty setting: the judge step is skipped and reported as "not run", and the run cannot be final. Reported: share judged faithful, and agreement with `judge_review.jsonl` on the cases both cover.
- **EV-12 Latency and cost.** Per answer, latency and cost read back from its Langfuse trace; reported p95 latency (NF-13: ≤ 8 s) and mean cost per question, plus cost per document from the extraction run (NF-20). Each case's result is also written to Langfuse as a score on its trace, so a failing case opens step by step.
- **EV-13 Outputs.** Each run writes `eval/results/<date>-<commit>-<label>.json` (every case: inputs, outcome, answer, sources, pass or fail with the reason, latency, cost, judge verdict). A full, non-partial run with the judge also rewrites `docs/evaluation.md`: date, commit, model ids (embedding, product, judge), the R-7 numbers against their targets, the R-8 table, judge agreement, p95 latency and cost, and every failing case. Both are committed by hand in a PR.
- **EV-14** The runner never skips a case silently: a case that errors is a failed case with its error, and the run goes on. It exits non-zero when any target is missed and prints the failing cases.

### The embedding choice (R-3)

- **EV-15** Running the retrieval set once per embedding model (after `python -m agent.reembed`, which exists) gives the Titan against Cohere comparison. The choice and the two tables go in an ADR. This needs the instance role to allow the Cohere model and a re-embed of the corpus: both need Tomer's yes, with a cost estimate, when 013b runs.

### Drafting help (should)

- **EV-16** `python -m eval draft retrieval|answers --listing <seed id>` proposes candidate cases from that listing's real chunks with one Sonnet call per listing, written to `eval/drafts/` (not committed). Drafts are never cases: Tomer edits, checks and moves them into the set with `reviewed: true`.

### Decided in 013a review (6 Dec 2026)

- **D-1** A case names its listing by `listing_id` until J-4 defines seed ids; then the field switches (EV-1).
- **D-2** Retrieval modes are 004's enum: `vector`, `fulltext`, `fused` (EV-9 says `text`).
- **D-3** `listing_card` is not a retrieval source (004's listing search never returns one); in `answers.jsonl` it matches a fact, badge or seller-reply citation with no document id.
- **D-4** The judge sees each answer sentence with the quotes it cites, not whole sources: no route returns a chunk's full text, and the quotes are already checked word for word (008 QB-5). A full-text route is added only if 013b shows the quotes are too thin.
- **D-5** The ask route allows 10 questions per listing per hour, so `answers.jsonl` spreads its 60 cases so no listing has more than 10; the runner warns before any call. No rate-limit exemption.
- **D-6** The fused ≥ 0.80 target applies to the Hebrew questions; the English row is reported. NF-13's p95 is the round trip the runner measures; the Langfuse p95 is shown beside it.
- **D-7** A malformed judgement counts as not faithful and is left out of judge agreement.
- **D-8** An extraction run re-reads documents, which re-stores and re-embeds their chunks (safe, CK-2; counted in the cost estimate). The price constants in `eval/src/eval/estimate.py` are checked against Bedrock pricing before the first paid run.
- Not built in 013a: EV-16 drafting and `eval cleanup` (the evaluation user's questions stay ordinary questions until 013b decides).

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-34 | The harness is tested in CI with made-up cases and Bedrock, agent-service and listing-service mocked; the evaluation itself runs by hand on real Bedrock, never in CI |
| Cost | A full run is about 25 reads (2 calls each), 100 searches (embeddings only), 60 answers and up to 60 judge calls. The runner prints the estimate first and needs `--yes` |
| Honest numbers | No silent skips (EV-14); partial runs are labelled and never become the report (EV-6) |
| Reproducible | The report names the commit, the model ids and the registry data date. Two runs may differ slightly; the report says so |
| NF-22 | No real plate, file or S3 key in the repo (EV-1) |

## 4. Interfaces

The runner consumes, as they exist: agent-service `POST /internal/v1/documents/read` and `POST /internal/v1/retrieval/search`; listing-service's sign-up, sign-in and public ask route; the Langfuse API for latency, cost and scores. New settings for the runner: `JUDGE_MODEL_ID`, `EVAL_USER_EMAIL`, `EVAL_USER_PASSWORD` (SSM secret), the service URLs. 011's instance policy already takes `judge_model_id`. If hiding the evaluation user's questions needs a listing-service change, it is the smallest one that works and is listed in the PR.

## 5. Acceptance criteria

013a, in CI:

1. **AC-1** Metric functions on hand-made tables: recall@5 per mode; extraction exact match per type; answer pass or fail for each combination of outcome, facts, cited source and marker; judge agreement.
2. **AC-2** Validation: a case with `reviewed: false`, a duplicate id, a bad schema, or wrong counts without `--partial`, is refused before any call, naming the case.
3. **AC-3** The marker check is case-insensitive and catches the marker split by punctuation or spaces.
4. **AC-4** A case whose request errors is reported failed with its error and the run continues; with all targets met the exit code is zero, with one missed it is non-zero and the failing cases are printed.
5. **AC-5** Without `--yes` the runner prints the call count and cost estimate and makes no call.
6. **AC-6** With `JUDGE_MODEL_ID` empty the judge is reported "not run" and the run is not final; a partial run never writes `docs/evaluation.md`.
7. **AC-7** With every dependency mocked, a run over made-up sets writes a results file and a report with every section of EV-13, and records one Langfuse score per case.
8. **AC-8** The judge request is built for the configured model with a structured verdict, and a malformed verdict counts as a failed judgement, not a crash.

013b, real, by hand:

9. **AC-9** The four set files hold reviewed cases in the R-6 counts.
10. **AC-10** One full run on the deployed system is committed, with `docs/evaluation.md` showing every number against its target, and the R-3 ADR written.
11. **AC-11** A missed target is reported as is; the fix is a separate change, and the report is never edited to pass.

## 6. Out of scope

Running the evaluation in CI. Evaluating find me a car's filters (015) and the price range (007). An evaluation UI. A managed evaluation service.

## 7. Needs a person

Tomer: the real documents; reviewing every case (about an hour for the questions, more for 25 documents' fields); 20 hand verdicts; yes to each paid run and to the Cohere comparison; asking staff for the judge model id. The Architect decides what to change if a target is missed: chunking, retrieval, prompt, or the target, with the reason written down.

## 8. Left to the Builder

Where the `eval` package sits in the workspace (keep it out of the service packages), the fact-pattern syntax, how the evaluation user's questions are hidden or cleaned up, the report layout, the cost estimate's prices (constants, commented with their source).
