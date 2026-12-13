# ADR 013 · Dated comparisons for Israeli vehicles

Accepted for spec 060 on 13 December 2026. Tomer requested a baseline refreshed daily, visible after plate lookup and on the buyer listing.

The [Q3 measurements](../data/registry-insights-2026-12-13.md) show why variant-only groups lose coverage and matching a name prefix mixes body styles. Group by exact normalized commercial name, manufacturer code, type and year with aligned registration year. Retain the variant key for reads and suppress ambiguous matches. The active registry can include the subject.

Use medians with explicit coverage. The 2024 readings concentrate in leased cars. Distinct ownership start months collapse transfers and can include dealers. Open records also include service campaigns. Keep each meaning explicit in both languages and in model context.

Publish dated aggregates inside the existing loader only on successful coherent inputs. Preserve the last good publication if any input or calculation fails. This adds aggregate storage and skips some legitimate comparisons, while keeping reads indexed and independent of raw-table swaps. Registry load date describes TurboBid's copy. It cannot certify when each source record changed.
