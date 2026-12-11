### Changed

- Buyers, MCP `get_listing` and the assistant see car documents only (vehicle licence, garage invoice, inspection report, odometer photo). Insurance policies, claims reports and `other` documents feed the badge rules and nothing a buyer can reach; a badge reason that rested on one keeps its text without that source (spec 047, ADR 010).
- The assistant answers about the car and its model, sends questions about the insurance to the seller as `not_provided`, answers accident and claims questions from the badge reasons, and never suggests a check-only document.
- Migration 0027 removes stored answer sentences that cite a check-only document, without notifying anyone.
