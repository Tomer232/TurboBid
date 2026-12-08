# 028 Vehicle paint colour comparison

## Goal

The Identity badge on a live Audi reported a red colour mismatch between `לבן` on the vehicle licence and `שנהב לבן` in the registry. Spec 006a currently compares the labels with case-insensitive literal equality. Both labels describe white paint. This hotfix clarifies the Identity check in requirements C-3 and C-6.

## Decision

- **VC-1 (C-3).** Keep the existing literal comparison. Two recognized single-colour labels within a base family also agree when either gives the general colour or both specify the same shade. Recognize Hebrew and English shade names and ignore supported finish terms. For example, `שנהב לבן` and `ivory white` are both ivory shades of white, and `אפור כהה מטלי` is dark grey. Apply the same comparison to either source. [Ministry registry examples](https://data.gov.il/he/datasets/ministry_of_transport/private-and-commercial-vehicles/053cea08-09bc-40ec-8f7a-156f0677aff3), [registry colour frequencies](https://rechevim.co.il/stats/colours).
- **VC-2 (C-3, C-6).** Different families and different explicit shades within a family still differ. Multicolour, ambiguous and unrecognized labels use the existing literal comparison. Recognition requires a supported colour label with only supported modifiers. A partial word or a colour word inside unrecognized wording is insufficient. On a difference, a false colour-change flag gives `identity.colour_mismatch`, a true flag gives `identity.mismatch_explained`, and a missing flag gives neither reason.
- **VC-3 (C-6).** Preserve the original licence and registry values in facts and reason parameters. Apply family comparison only to the Identity paint-colour rule.

The deterministic comparator distinguishes compatible colours, conflicts and uncertainty. For the two-source badge, uncertain labels still use literal equality. Evaluation remains local under spec 006a's existing performance budget. Stored facts, APIs and events retain their current shapes.

## Acceptance

1. `לבן` and `שנהב לבן` agree in either order. Plain red agrees with light red. The same explicit shade agrees across Hebrew and English and across supported finishes.
2. Red versus white, dark red versus light red, multicolour versus white, and ambiguous or unknown labels containing a known colour word still differ. Silver and grey retain distinct families.
3. A genuine difference keeps the existing true, false and missing flag outcomes. Its reason carries both original values and their fact IDs.

Licence extraction, registry ingestion, upload and recheck workflows, and all other Identity rules are outside this fix.
