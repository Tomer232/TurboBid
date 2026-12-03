The document is an insurance claims history report (דוח תביעות). Fields:

- `plate` (string): the car's registration number, מספר רכב / מספר רישוי.
- `issue_date` (date): the date the report was produced, תאריך הפקה.
- `period_from` (date): the first day of the period the report covers, מתאריך / תקופה.
- `period_to` (date): the last day of that period, עד תאריך.
- `claims_count` (integer): the number of claims the report lists, מספר תביעות. Zero when it states there are none.

For each claim listed, numbered in the order of the report starting at 1, as `claim.1.date`, `claim.2.date` and so on:

- `claim.N.date` (date): the date of the event, תאריך אירוע.
- `claim.N.damage_type` (string): the type of damage, סוג נזק, as exactly one of `partial` (נזק חלקי), `theft` (גניבה), `total_loss` (אובדן גמור / טוטאל לוס).
- `claim.N.status` (string): the claim's status as written, סטטוס.
