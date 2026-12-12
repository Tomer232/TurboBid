# ADR 011 · Seller disclosure and vehicle history

Accepted by Tomer on 12 December 2026. Target behaviour, pending implementation in [051](../specs/051-disclosure-and-vehicle-history.md). Amends ADRs 007 and 008. The source restrictions in ADRs 009 and 010 still apply.

## Decision

The Seller shield measures disclosure during this seller's ownership. The Car badge reports what we know about this vehicle, including verified earlier findings. The two can legitimately point in different directions.

| Question | Decision | Why |
|---|---|---|
| How much claims history do we request? | The shorter of current ownership and three years. Keep the existing 30-day reporting lag. | A buyer who bought from a dealer may have no access to a previous owner's records. A twenty-year owner need not supply twenty years of reports. |
| When do we ask about maintenance? | Ask after 24 calendar months without a documented routine service in this ownership. Keep older visits. | A missing invoice cannot establish that a service was skipped. A service a year and a week ago still counts. |
| What survives a sale? | Retain established vehicle facts across listings and owners, with their dates, sources and corrections. | A transfer cannot erase a documented collision or reset the mileage timeline. Each new seller earns their own disclosure level. |

### Boundary decisions confirmed by Tomer, 12 Dec

- A recent owner without service evidence sees the unearned segment. Ask only after 24 calendar months.
- Only an explicitly cosmetic-only record tied to the same incident can support a notice instead of a yellow finding. Contradictory evidence prevents the downgrade.
- Only an independently validated corrected source revision can invalidate or supersede a retained event. Neither file withdrawal nor manual override clears it.
- Within the same red partition, compare disclosure level first, then distinct routine visits, then the actual share of the requested claims window covered.

## Alternatives considered

- Green Car after a licence and dashboard photo would give the same reassurance to two cars with very different unseen accident histories. Those uploads earn Seller level 1.
- A mixed yellow and green shield would make a seller who disclosed a repair look less forthcoming. Keep one three-piece outline for Seller and a separate finding for Car.
- Asking for continuous maintenance records would turn small gaps into warnings. One recent routine visit earns the segment. Additional distinct visits improve ranking.
- Keeping only listing-level facts would lose earlier findings on resale. Sharing old document collections would violate listing isolation. Carry forward only validated, vehicle-specific facts through the badge rules.

## Consequences

Missing history is grey. Known findings take priority over gaps. An earlier claim alone does not establish a collision. A seller statement stays attributed. Buyers see a finding and the period checked, and can inspect the supporting reasons. A green badge makes no guarantee about events outside the evidence.

Before publication the seller can correct an entry or replace a file and recheck. A genuine unresolved contradiction has a consequence the seller sees before proceeding. A corrected typo leaves no public warning. A seller cannot select a value that overrides independent evidence.

The [Ministry's change flag](https://www.gov.il/he/Departments/DynamicCollectors/private_vehicle_history_1?skip=0) covers colour, tyre size and LPG. The flag alone establishes no collision. The [vehicle licence](https://www.gov.il/he/pages/vehicles_licences?chapterIndex=2) can record a safety-damage repair and inspection. The printed repair date belongs to the repair. An accident date needs separate evidence.

Presentation-only simulated documents on approved cars must be visibly identified and isolated from real vehicle history, buyer results and measured evaluations. No real identifiers or documents go into the repository.
