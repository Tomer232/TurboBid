### Added

- Each OK registry load that brings vehicles, mileage, ownership and recalls together on one data date now publishes dated model comparisons. A comparison covers one Israeli cohort: the make, model type, commercial name and a year in which the cars were both made and first registered. The load also keeps the history of every publication and compares car counts with the previous publication (spec 060 RI-1, RI-3).
- A comparison holds the active car count, the median last-test mileage and age from valid readings, median recorded ownership periods, the leasing or rental marker, open recall vehicles and campaigns, and the most common colour family. Every figure carries its denominator. A figure is withheld under 30 observations or half the cohort. Both mileage medians are withheld as "insufficient comparable readings" when fleet use skews the tested sample by 20 points or more (spec 060 RI-2).
- The comparison appears as a neutral bilingual panel after a seller's plate lookup and in the sell chat, as well as beside the buyer badges (spec 060 RI-5).
- The model-only answer template gives the assistant the same figures, scope and load date (spec 060 RI-5).
- `services/listing/MODEL_COMPARISONS.md` documents the first load, retries, dates, the comparison and a read-only audit query.

### Changed

- The model statistics a plate lookup, a sell-chat turn, listing detail and the internal route return now come from the published comparison. They are withheld once older than `REGISTRY_STALE_DAYS`. Legacy unpublished rows are never served (spec 060 RI-4).
- The assistant uses a model statistics chunk only when it was rendered from the exact publication listing-service serves for the question, the load run that published it. A same-day correction, expired, withheld, legacy or not-yet-refreshed figures are never treated as fresh evidence. An unchanged same-day retry moves the revision without a new embedding (spec 060 RI-5).
- The nightly model statistics refresh also takes the live listings' model keys, each once, so a model whose figures were withheld for a while gets its chunk back once it qualifies again, without another listing going live (spec 060 RI-5).
- A model statistics source is given to the assistant whole, in both languages, instead of being cut at 1,200 characters; a text that would exceed its 2,400-character limit is withheld, never cut (spec 060 RI-5).
