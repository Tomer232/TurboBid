# Offline paired search replay (050.1)

From the repository root with the project interpreter and dependencies active, run

```sh
cd eval
python -m search search/mock.json
python -m search
python -m search path/to/redacted-recording.json
```

The first command exercises one correct control and one deliberately wrong cap and result.
The second prints the empty coverage report. It must have zero passes. All requests go
through an in-memory HTTPX MockTransport. The commands print JSON to stdout and make
no service, model or database calls. The installed spec 013 CLI is unchanged.

## Inputs

[The draft](../../docs/specs/048/search-cases.md) supplies the exact bilingual actions.
Use only those prompts. A bracketed edit or a follow-up is a replay step, not a new API.
Capture the response **after** the action, including any retained constraints.
[targets.txt](targets.txt) lists turns in order. Its four semicolon-separated columns
are hard predicates, preferences, response type and revisions. Empty trailing columns
default to no preferences, ordinary search and no revisions. Spaces mean AND, a pipe
separates OR branches, commas list accepted values and a slash separates independent
preferences or choices. Integer inequalities use inclusive bounds in NIS or whole km.
Unknown, absent and null evidence fails even a negation. Zero owners or seats is unknown.
The 048 evidence audit leaves nominal designation and range unverified. B020, B022,
B027 and B084 retain those parsed predicates and expect an explanation pending review.

[probes.txt](probes.txt) contains independent partial fact controls for the cases with
vehicle predicates to exercise. Left of the semicolon are positives. Right of it are
changes to the first positive that must fail. The tests run these controls against the
oracle. They are never added to a recording or counted as observed search responses.

Use [mock.json](mock.json) as the redacted input shape. Replace the test controls with
independently reviewed observations and set source to `recorded`. Do not commit captures,
raw cards, plates, seller data or user text. Use stable local aliases across languages
and turns. The schema in [recording.py](recording.py) rejects extra card fields.

- `snapshots["B001.1"]` is shared by both languages. Record the frozen time, evidence
  and rule revision in version. Supply the full inventory in descending unfiltered
  trust order, with normalized lower-case facts as used by the targets. Use integers
  for numeric measurements, strings for model names, and yes/no strings for flags.
  Use audited facts for sports identity, styling, conventional fuels and hybrid
  subtypes. Do not derive them from the tested results. Keep snapshots fixed except
  for the bid and expiry sequences. Optional ties are pairs of otherwise equally
  ranked aliases, preferred first.
- `observations["B001.1.en"]` holds the exact action text and a projected FindOut.
  Retain filters, criteria, notices, clarification and alternatives as returned.
  Keep only listing.id and the sanitized why in each result. Optional eligible_ids
  is the observed **complete** pre-ranking set. Omit when unobserved. factual_ids
  lists independently checked factual explanations. An empty list means checked
  and none correct. Include cache (cold or warm) and ms only when measured.
- 050.2 does not define a semantic vocabulary for criterion keys. Map each opaque
  key in the top-level criteria dictionary to its reviewed predicate expression,
  e.g. `{"odometer-limit-482":"km<=482","hybrid-boost":"prefer:hybrid=yes"}`.
  Canonical expressions can also be used directly as keys. Use a stable unique key
  for each distinct meaning in one recording.
- In meanings, map exact reviewed questions and notices to their semantic codes,
  e.g. `{"What does 100 mean?":"ask:100","SUV up to 100 NIS":"body=suv price<=100"}`.
  Map every full choice text to its complete revised predicates. For a notice that
  itself invites an edit, map the same text with `#edit` appended to the proposed
  revision. Use `edit` for the B095 edit invitation. The scorer checks those mappings
  against the targets. Review the actual text independently before labeling it.
  Script checks alone cannot establish fluency, grounding or correct translation.

## Reading the report

Each language has 100 scenarios and 115 turns. Pair agreement compares observations
directly, so two identical mistakes can agree while both fail interpretation.
The ten groups mirror the draft. Each metric counts one scenario per applicable ID.
Any failed turn wins over a gap, and a gap wins over a pass. Attempted is passed plus
failed. Gaps include missing turns, absent pre-ranking IDs, missing reviews, no
negative control, unobserved boundaries or unmet inventory preconditions. The
`missing` stage passes if every eligible candidate was retrieved. The `forbidden`
stage passes if no ineligible ID was returned. Display checks the five-card limit
separately. Pair display differences flag order or membership changes for review.
Notices are scored in three stages, each reported with its own denominator, zero
included (063C). `applied_preference` counts a signal notice such as
`notice:performance`, which discloses a preference that was used. `family_interpretation`
counts `notice:family`. `unsupported_preference` counts any other notice, so recordings
made before 063C still score. A notice never proves an order: when performance is
preferred, `tie_break` checks that of two shown cars meeting the same preferences, the
one with more known horsepower comes first, and is a gap when no such pair was shown.
B066 was `gearbox=automatic ; enjoyment=yes ; notice:enjoyment` with the probe
`gearbox=automatic sports=no ; gearbox=manual` until 063C (ADR 016).
Timings are nearest-rank p95 per cache state over labeled observations only.
The source label applies to the whole report. Never combine mock and measured runs.

Real inventory mapping, bilingual review, UI locale and chip behavior, evidence
provenance and live quality/latency targets remain unverified by mock replay.
