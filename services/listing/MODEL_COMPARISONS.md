# Dated model comparisons (060)

The registry loader publishes the model comparisons buyers and sellers see beside a car
(spec 060 RI-3). Publication has no scheduler or command of its own: it is the last step of a
registry load, under the same loader lock, for the first load and every later one.

## When a load publishes

`execute_run` publishes only when all of these hold:

1. The run is OK.
2. `vehicles`, `mileage`, `ownership` and `recalls` were all loaded in this run.
3. Those four datasets share one non-null `data_date` in `registry.datasets`.
4. That date is not older than the newest date in `registry.model_stats_publications`.

Otherwise the earlier comparisons, their dates and their history stay exactly as they were.
The raw datasets the run did load stay committed. The run's `model_stats` field (in
`registry.load_runs` and `GET /registry/load/{run_id}`) records the outcome:

| `status` | `reason` | Meaning |
|---|---|---|
| `published` | null | History for `data_date` written and current comparisons replaced |
| `skipped` | `run_not_ok`, `inputs_not_loaded`, `mixed_data_dates` | Nothing changed |
| `refused` | `older_than_published` | The inputs are older than the last publication |
| `failed` | `build_failed` | The build rolled back; the run is `partial` with error `model_stats_failed` |

A published result also carries `cohorts`, `variant_keys` and `duration_s`. The same fields
are logged under `registry model stats`. Error messages and row values are never logged.

## First load

On an empty migrated database (listing migration 0033), run the documented first load:

    uv run python -m listing.registry_load

The run loads all datasets and then publishes the first date. That date has no comparison:
`previous_data_date` and `car_count_change` are null on every row.

## Retries and dates

- **Same date again.** A retry after a partial run, or a repeated load of the same files,
  replaces that date's history and the current comparisons in one transaction. It does not
  move the previous date and does not report a change against itself.
- **A new date, after any gap.** The new date is compared with the latest date published
  before it, whatever that is. A cohort missing on that date gets a null change. A cohort
  gone from the new data disappears and is not carried forward.
- **An older date.** The load is refused and nothing changes.
- **Build failure.** History and current comparisons roll back together. The run is
  marked partial, so the next normal load tries again.

Each publication has a revision: the id of the load run that published it, returned as
`revision` by the internal model-stats route. agent-service stores it with the model
statistics chunk and uses the chunk only while listing-service serves that same revision, so
a same-day correction makes the old text unusable until the nightly refresh re-renders it.
The refresh also takes the live listings' model keys, so a model that stops qualifying loses
its chunk and gets it back on the first refresh after it qualifies again.

Readers are never locked out. The current table is replaced with `DELETE` and `INSERT` inside
the publishing transaction, never with `TRUNCATE`, so a concurrent read sees either the old
comparison or the new one. Every read also applies `REGISTRY_STALE_DAYS` (default 3) to the
published date. Stale comparisons are withheld everywhere, and the internal route answers 404
`no_stats`.

## Audit query (read only)

This query compares each published date with the one before it. It reads aggregates only:
no plate or personal field is stored in these tables.

```sql
SELECT p.data_date,
       p.run_id,
       p.built_at,
       p.cohort_count,
       p.variant_key_count,
       sum(h.car_count)                                  AS cars,
       count(*) FILTER (WHERE h.median_last_test_km IS NOT NULL) AS cohorts_with_mileage,
       count(*) FILTER (WHERE h.mileage_withheld_reason = 'insufficient_comparable_readings')
                                                         AS cohorts_skewed_by_fleet_use,
       lag(p.data_date) OVER (ORDER BY p.data_date)      AS previous_date
FROM registry.model_stats_publications p
JOIN registry.model_cohort_history h USING (data_date)
GROUP BY p.data_date, p.run_id, p.built_at, p.cohort_count, p.variant_key_count
ORDER BY p.data_date;
```
