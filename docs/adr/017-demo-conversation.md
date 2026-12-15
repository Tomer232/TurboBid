# ADR 017 · Explicit seller intent and buyer actions in context

Accepted by Tomer on 15 Dec 2026. [Task queue](../specs/065/README.md).

## Context and alternatives

The existing two-turn threshold changes what is visible before a buyer can refer to it. Form-style seller prompts consume the short demo. Feeding screenshots into every turn adds latency and risks confusing duplicate cards. Giving a model bid authority would discard existing auction protections.

## Decision

Use existing private intake, typed interpretation, listing evidence and auction operations. Explicit authenticated sell commands with a plate enable private autosave. Lookup alone does not. Ask for current km when no usable odometer or typed value exists. Only the seller approves publication. Keep current checks. Public buyer answers remain grounded in a single resolved listing at a time. Resolve references from the view at send time, preserve the target for follow-ups and require a human click for each exact bid.

For 065 this supersedes the no-Sell navigation and separate intake confirmation in ADR 013, the two-turn threshold in 049, the summary-save rule in Q-17 and exploratory city clarification in 063. Preserve the earlier form as a compatibility path. The prohibition on autonomous bidding remains. The explicit confirmation may be inline under B-14. ADR 016 evidence scope remains in force.

For 065P and 065Q, Find checks live eligibility and lifestyle suitability before ordering. An explicit price, model year, mileage or documentation order covers every eligible match. Use the current bid or the opening price when unbid, with unknown values last. A budget alone only filters. A refinement replaces a previous order and retains other conditions. A new search starts fresh.

Required family searches use five seats by default and retain a buyer’s own seat constraint. Require a verified sedan, station wagon, SUV or MPV and reject known door counts below four. Missing door counts are acceptable. Stale, conflicting or missing bodies cannot establish eligibility. This misses some family hatchbacks until reliable space or segment evidence is available. Neither gross weight nor unverified dimensions establish size. A seat count alone does not request a family car.

Break ties and rank unsorted matches by badge strength, then the buyer’s preferences and verified evidence such as sports classification, manual gearbox and known horsepower. Card similarity may resolve remaining relevance ties. Keep deterministic ties and count all matches before limiting the ordered prefix to 200 and splitting off five cards. Browse order, watch membership and badge calculations stay unchanged.

## Consequences

Existing draft operations and revision conflicts stay authoritative. Selecting Buy resets the conversation target without losing the seller’s saved work. A choice is required when two distinct visible cars match. A mock pass cannot establish production latency or inventory quality. Keep the current draft write switch for rollback and existing owner access to saved records.
