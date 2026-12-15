### Changed

- Sell and Buy are the primary navigation (065A, ADR 017). Sell opens the home page's sell view at once, also as the `?sell` deep link; Buy and the logo return to unfiltered live auctions and end the sell view without touching a saved draft. Closed auctions moved to a link on the home page's list.
- The first buyer message opens the conversation beside the results with one pending turn, replacing the second-turn threshold. An empty message sends nothing, a second Enter does not send twice, and a reply that arrives after Sell or Buy changes nothing.

### Added

- Web-only Sell, Buy and submit signals in the conversation provider, each submit carrying a unique turn id and the view generation, announced before the layout changes.
