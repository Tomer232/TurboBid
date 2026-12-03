The document is a vehicle licence (רישיון רכב). Fields:

- `plate` (string): the registration number, מספר רכב / מספר רישוי.
- `vin` (string): the chassis number, מספר שלדה.
- `make` (string): the manufacturer, תוצר / יצרן.
- `model` (string): the model name, דגם / כינוי מסחרי.
- `year` (integer): the year of manufacture, שנת ייצור.
- `colour` (string): the colour, צבע.
- `ownership_date` (date): the date the current owner's ownership started, תאריך בעלות / בעלות מתאריך.
- `validity_date` (date): the date the licence is valid until, תוקף רישיון / בתוקף עד.
- `tyre_front` (string): the front tyre size, צמיג קדמי.
- `tyre_rear` (string): the rear tyre size, צמיג אחורי.
- `lien_remark` (boolean): true when the licence carries a lien or pledge remark (שעבוד / משכון / עיקול), false when the remarks area states there is none. Leave it out when the licence says nothing about it.
