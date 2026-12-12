### Fixed

- Typing the same "find me a car" words again within ten minutes no longer calls Bedrock twice more: agent-service keeps the last 256 validated filter parses and the last 256 card-query vectors in memory, keyed by the query with its whitespace collapsed and by the model. Failed or `sell` parses are never kept, and listings, cards and rankings are still read fresh on every search; a repeat search is still one `find_filters` trace, marked `cache: hit`, with no model call or tokens inside it (spec 015 FA-1, FA-4, FB-4, NF-13).
