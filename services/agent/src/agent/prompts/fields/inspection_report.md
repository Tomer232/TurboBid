The document is a pre-purchase inspection report from a testing station (דוח בדיקת רכב). Fields:

- `plate` (string): the car's registration number, מספר רכב / מספר רישוי.
- `vin` (string): the chassis number, מספר שלדה.
- `date` (date): the date of the inspection, תאריך בדיקה.
- `station_name` (string): the name of the testing station, שם המכון.
- `station_licence_number` (string): the station's licence number, מספר רישיון המכון.
- `odometer` (integer): the distance on the odometer in kilometres, קילומטראז' / ק"מ.

One finding per section, each as exactly one of `ok` (תקין), `minor` (a remark or minor defect: הערה / ליקוי קל), `fault` (a defect: פגום / לא תקין / ליקוי):

- `finding.engine`: engine, מנוע.
- `finding.gearbox`: gearbox, תיבת הילוכים.
- `finding.brakes`: brakes, בלמים.
- `finding.suspension`: suspension and steering, מתלים / היגוי.
- `finding.chassis_body`: chassis and body, שלדה ומרכב.
- `finding.airbags`: airbags, כריות אוויר.
