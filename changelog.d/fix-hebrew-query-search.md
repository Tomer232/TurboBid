### Fixed

- A question asked in English now finds the Hebrew document page that answers it (spec 008 QB-3a): each `search_chunks` call puts its search text into Hebrew with one Claude Haiku 5.5 call (`QUERY_TRANSLATION_MODEL_ID`, at most 200 output tokens, thinking off), searches with both texts and fuses the two rankings by reciprocal rank fusion, cut to 8 chunks. A translation that fails, takes over 2 s or comes back empty leaves the original search and a warning in the log, never a `503`. Hebrew questions search once, as before.
