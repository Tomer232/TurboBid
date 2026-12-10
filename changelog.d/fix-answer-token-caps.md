### Fixed

- The listing assistant's output caps rise from 800 to 2,000 tokens per step and from 1,000 to 2,500 for the final answer, thinking included, so a question answered in a document's transcript no longer comes back `not_provided` because thinking used up the cap (spec 008 QB-2, NF-18).
