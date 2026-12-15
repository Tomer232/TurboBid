# ADR 017 · Explicit seller intent and buyer actions in context

Accepted by Tomer on 15 Dec 2026. [Task queue](../specs/065/README.md).

## Context and alternatives

The existing two-turn threshold changes what is visible before a buyer can refer to it. Form-style seller prompts consume the short demo. Feeding screenshots into every turn adds latency and risks confusing duplicate cards. Giving a model bid authority would discard existing auction protections.

## Decision

Use existing private intake, typed interpretation, listing evidence and auction operations. Explicit authenticated sell commands with a plate enable private autosave. Lookup alone does not. Ask for current km when no usable odometer or typed value exists. Only the seller approves publication. Keep current checks. Public buyer answers remain grounded in a single resolved listing at a time. Resolve references from the view at send time, preserve the target for follow-ups and require a human click for each exact bid.

For 065 this supersedes the no-Sell navigation and separate intake confirmation in ADR 013, the two-turn threshold in 049, the summary-save rule in Q-17 and exploratory city clarification in 063. Preserve the earlier form as a compatibility path. The prohibition on autonomous bidding remains. The explicit confirmation may be inline under B-14. ADR 016 evidence scope remains in force.

## Consequences

Existing draft operations and revision conflicts stay authoritative. Selecting Buy resets the conversation target without losing the seller’s saved work. A choice is required when two distinct visible cars match. A mock pass cannot establish production latency or inventory quality. Keep the current draft write switch for rollback and existing owner access to saved records.
