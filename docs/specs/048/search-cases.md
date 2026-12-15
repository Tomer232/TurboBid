# 048 · Buyer search evaluation draft

For discussion under [048](../048-bilingual-search.md), S1–S7 and Q-11 through Q-14, I-11. Human sign-off and inventory mapping pending. IDs stay fixed across edits. Each row is one scenario run independently in each language. Read successive actions in spoken order, left to right in English and right to left in Hebrew. Brackets describe an action in the UI.

## Reading the cases

- **Find** is the default. The fourth column gives all hard conditions joined by AND unless grouped with OR. Only **prefer** changes ranking. Everything else is unconstrained. The last column tests a boundary or plausible mistake, assuming all other conditions hold. A positive example means eligible before ranking. No example asserts a listing exists.
- **Ask** holds the stated context, returns no cars and asks one question in the request language with choices and room to rephrase. **Explain** identifies an unsupported requirement, holds any other conditions and invites the indicated edit before searching. **Zero** requires a verified empty exact set. Neither uncertainty nor missing capability counts as zero.
- Every Find requires a live auction at request time. P is current auction price in whole NIS, starting price before the first bid. Never infer final cost. Y is vehicle year, O registry owners including current (0 unknown), S total seats, D odometer in km, R driving range in km. Missing evidence fails every hard predicate, including exclusions. A known grey badge is a colour. Missing badge data is unknown.
- **Proposals for review.** Use NIS for unqualified local budgets with clear scale, k or K for thousands, bare marked budget amounts as inclusive caps, and explicit intervals inclusive unless worded otherwise. Treat hybrid as including plug-in hybrids (PHEVs) unless narrowed. Standalone petrol and diesel categories mean conventional engines unless the wording refers to engine presence. BEV means battery electric only. Use exact seat counts only when explicit. B013 proposes asking about a unitless fragment without a budget cue. B001 treats “up to 80K” as the approved price idiom. Compare preferences with other ranking factors held equal.
- Conditions beyond the existing typed filters are proposed semantic targets. Where a required field or rule is unavailable, expect Explain with the missing evidence named and an editable condition. Preserve the parsed target for scoring. Ignore unsupported preferences with disclosure. No new API or classification rule is approved here.

## 01 · Prices and boundaries

| ID | English | עברית | Shared expectation | Include / exclude probe |
|---|---|---|---|---|
| B001 | SUV up to 80K | ג׳יפון עד 80 אלף | SUV, P ≤ 80000 | Accept 80000, reject 80001 and sedans. |
| B002 | Electric 50,000 NIS | חשמלית עד 50,000 ש״ח | BEV, P ≤ 50000 | Accept BEV at cap, reject plug-in hybrid below it. |
| B003 | SUV up to 100 NIS | ג׳יפון עד 100 שקל | SUV, P ≤ 100 | Include 100, exclude 101. Never multiply. |
| B004 | Anything under ₪45,500 | כל רכב בפחות מ־45,500 ₪ | P < 45500 | Accept 45499, reject 45500. |
| B005 | My budget is sixty grand for a Toyota | יש לי שישים אלף לטויוטה | Toyota, P ≤ 60000 | Accept any Toyota at cap, exclude other makes. |
| B006 | Between 30k and 42.5k shekels | בין 30 ל־42 וחצי אלף שקל | 30000 ≤ P ≤ 42500 | Include both ends, exclude 29999 and 42501. |
| B007 | Over 25,000 shekels but no more than 40,000 | מעל 25 אלף שקל ועד 40 אלף כולל | 25000 < P ≤ 40000 | Exclude lower endpoint only of the two. |
| B008 | A manual for ₪35k tops | ידנית גג 35 אלף ש״ח | Manual, P ≤ 35000 | Include manual at cap, exclude automatic. |
| B009 | At least NIS 90,000 | מ־90,000 ש״ח ומעלה | P ≥ 90000 | Include 90001, exclude 89999. |
| B010 | Show me hatchbacks with a starting price below 20K | האצ׳בקים עם מחיר פתיחה מתחת ל־20 אלף | Hatchback, opening price < 20000 | Allow a higher current bid, reject opening at 20000. |

## 02 · Numbers that need context

| ID | English | עברית | Shared expectation | Include / exclude probe |
|---|---|---|---|---|
| B011 | SUV 100 | ג׳יפון 100 | Ask if 100 means up to ₪100000 or something else. Keep SUV. | Offer literal ₪100 too. Apply neither yet. |
| B012 | Sports car up to 300 miles | רכב ספורט עד 300 מייל | Ask odometer or range. Keep sports, ≤ 300 mi. | Retain miles, set neither D nor R yet. |
| B013 | Honda 80k | הונדה 80 אלף | Ask whether the 80000 limit is price or mileage. Keep Honda. | Accept either unit on reply. No double cap. |
| B014 | Mazda 3 | מאזדה 3 | Mazda, model 3 | Include Mazda 3, exclude Mazda 2. No owner limit. |
| B015 | A 2020 Corolla | קורולה שנת 2020 | Toyota Corolla, Y = 2020 | Exclude 2019 and 2021. No price. |
| B016 | Peugeot 2008 from 2021 onwards | פיג׳ו 2008 משנת 2021 ומעלה | Peugeot 2008, Y ≥ 2021 | Accept 2021, reject 2020 and model 208. |
| B017 | I need exactly seven seats | רכב עם שבעה מקומות בדיוק | S = 7 | Include 7, exclude 6 and 8. |
| B018 | Around ₪75,000 for an automatic | אוטומטית בסביבות 75 אלף שקל | Ask acceptable price bounds or a soft target. Keep automatic and ₪75000. | Offer a cap or flexible target, invent no tolerance. |
| B019 | A Kia under $20,000 | קיה בפחות מ־20 אלף דולר | Explain unsupported dollar comparison. Request NIS cap, retain Kia and strict bound. | No exchange rate or ₪20000 substitution. |
| B020 | A Hyundai with a 1.6 litre engine | יונדאי עם מנוע 1.6 ליטר | Hyundai, nominal engine size 1.6 L | Include documented 1.6 designation, exclude 1.4. No arbitrary cc rounding. |

## 03 · Distance and units

| ID | English | עברית | Shared expectation | Include / exclude probe |
|---|---|---|---|---|
| B021 | Up to 300 miles on the odometer | עד 300 מייל במד המרחק | D ≤ 482 whole km | Include 482, reject 483 regardless of R. |
| B022 | EV with at least 300 miles of range | חשמלית עם טווח נסיעה של לפחות 300 מייל | BEV, R ≥ 483 whole km | Include 483, reject 482. D irrelevant. |
| B023 | Less than 100k km on the clock | פחות מ־100 אלף ק״מ על השעון | D < 100000 | Include 99999, exclude 100000. |
| B024 | A diesel that’s done 120,000 to 150,000 km | דיזל שעשה בין 120 ל־150 אלף ק״מ | Diesel, 120000 ≤ D ≤ 150000 | Include both limits, reject lower mileage too. |
| B025 | No more than 80 km on the clock | עד 80 קילומטר על השעון | D ≤ 80 | Accept 80, reject 81 and 80000. |
| B026 | Under 50,000 miles driven | פחות מ־50 אלף מייל על השעון | D < 80467.2 km | Include 80467, exclude 80468. |
| B027 | Electric, at least 400 km of range and under 40k km driven | חשמלית עם טווח של לפחות 400 ק״מ ופחות מ־40 אלף ק״מ על השעון | BEV, R ≥ 400, D < 40000 | Include R 400, reject D 40000 or unknown R. |
| B028 | Up to 90k shekels and at most 60k km | עד 90 אלף שקל ועד 60 אלף ק״מ | P ≤ 90000, D ≤ 60000 | Accept both caps together, reject swapped limits. |
| B029 | At least 150 horsepower | רכב עם לפחות 150 כ״ס | Power ≥ 150 hp | Include 150, exclude 149 and unknown power. |
| B030 | EV up to 350 km | חשמלית עד 350 ק״מ | Ask D or R. Keep BEV, ≤ 350 km. | Offer both, never reverse to minimum range. |

## 04 · Vehicle identity and performance

| ID | English | עברית | Shared expectation | Include / exclude probe |
|---|---|---|---|---|
| B031 | Sports car | מכונית ספורט | Dedicated sports model OR genuine performance variant | Admit MX-5, i20 N and Polo GTI. Exclude Q3 S Line styling alone and ordinary Polo. |
| B032 | Show me hot hatches | תראה לי הוט האצ׳ים | Performance hatchback | Admit Polo GTI and i20 N, exclude MX-5 and standard i20. |
| B033 | A sports car but no convertibles | רכב ספורט אבל בלי קבריולטים | Sports, non-convertible | Allow qualifying fixed roofs, reject open tops and unknown roof type. |
| B034 | Just the Hyundai i20 N, no N Line | רק יונדאי i20 N, בלי N Line | Hyundai i20 N | Include registry I20N PERFORMANCE, exclude N Line and base i20. |
| B035 | Audi Q3 with the S line package | אאודי Q3 עם חבילת S ליין | Audi Q3, S Line | Accept documented package, reject standard Q3. No sports requirement. |
| B036 | Mazda MX5 under 150 grand | מאזדה MX-5 בפחות מ־150 אלף שקל | Mazda MX-5, P < 150000 | Allow MX 5 S below cap, exclude Mazda 5 and cap itself. |
| B037 | A sporty-looking hatch, performance doesn’t matter | האצ׳בק במראה ספורטיבי, הביצועים לא חשובים | Hatchback, sports styling | Allow evidenced styling package alone, reject power alone as proof of looks. |
| B038 | No sports cars, just regular hatchbacks | בלי רכבי ספורט, רק האצ׳בקים רגילים | Hatchback, known non-sports | Allow ordinary Polo, exclude GTI. Unclassified is insufficient. |
| B039 | A two-seat sports car, manual only | מכונית ספורט עם שני מושבים וגיר ידני בלבד | Sports, S = 2, manual | Include qualifying manual two-seater, reject four-seat performance trim. |
| B040 | A 2022 or newer sports car for up to 120K | רכב ספורט מ־2022 ומעלה עד 120 אלף שקל | Sports, Y ≥ 2022, P ≤ 120000 | Accept both boundaries, reject older sports and cheaper styling-only cars. |

## 05 · Alternatives within a request and negation

| ID | English | עברית | Shared expectation | Include / exclude probe |
|---|---|---|---|---|
| B041 | Toyota or Honda, automatic either way | טויוטה או הונדה, בשני המקרים רק אוטומט | (Toyota OR Honda), automatic | Include both automatic makes, exclude manual Toyota. |
| B042 | Sedan or SUV under ₪65k, no diesels | סדאן או ג׳יפון בפחות מ־65 אלף שקל, בלי דיזל | (Sedan OR SUV), P < 65000, no diesel engine | Include petrol sedan, exclude diesel hybrid SUV and sedan at cap. |
| B043 | Either an electric Kia or a hybrid Toyota | קיה חשמלית או טויוטה היברידית | (Kia AND BEV) OR (Toyota AND hybrid) | Include both branches, reject electric Toyota and hybrid Kia. |
| B044 | Anything but Mazda or Subaru | הכל חוץ ממאזדה וסובארו | Make outside {Mazda, Subaru} | Allow other known makes, exclude both named makes. |
| B045 | Automatic, neither hybrid nor electric | אוטומטית, לא היברידית ולא חשמלית | Automatic, non-hybrid, non-BEV | Allow conventional automatic petrol, reject plug-ins and BEVs. |
| B046 | A hybrid that doesn’t plug in | היברידית בלי אפשרות לטעינה משקע | Hybrid, non-plug-in | Allow confirmed conventional hybrid, exclude PHEV and unknown subtype. |
| B047 | Plug-in hybrid or fully electric, up to 110K | פלאג־אין היברידית או חשמלית מלאה, עד 110 אלף שקל | (PHEV OR BEV), P ≤ 110000 | Admit either at cap, reject ordinary hybrids. |
| B048 | Corolla or Yaris, but no hatchbacks | קורולה או יאריס, אבל בלי האצ׳בקים | Toyota (Corolla OR Yaris), non-hatchback | Allow qualifying sedans, reject hatchbacks of either model. |
| B049 | At least five seats and either manual petrol or automatic diesel | בנזין ידנית או דיזל אוטומטית, בכל מקרה לפחות חמישה מקומות | S ≥ 5 AND ((manual AND petrol) OR (automatic AND diesel)) | Admit both valid combinations, reject automatic petrol and four-seat diesel. |
| B050 | A Kia, just not a Niro, from 2019 on | קיה מ־2019 ומעלה, רק לא נירו | Kia, model other than Niro, Y ≥ 2019 | Allow other known Kia models, exclude every Niro variant. |

## 06 · Owners, seats and badges

| ID | English | עברית | Shared expectation | Include / exclude probe |
|---|---|---|---|---|
| B051 | First-hand cars only | רק יד ראשונה | O = 1 | Accept 1, exclude 0 and 2. |
| B052 | Automatic with no more than two owners | אוטומטית עד יד שנייה כולל | 1 ≤ O ≤ 2, automatic | Include first and second owners, reject third and missing O. |
| B053 | Fewer than three owners and at least six seats | פחות משלוש ידיים ולפחות שישה מקומות | 1 ≤ O < 3, S ≥ 6 | Accept 2 and 7 seats, reject 3 owners or missing S. |
| B054 | Room for five including the driver | רכב לחמישה אנשים כולל הנהג | S ≥ 5 | Include 5 and 7, exclude 4. Add no family label. |
| B055 | Seven seats or more, 2020 or newer | שבעה מקומות ומעלה, שנת 2020 ומעלה | S ≥ 7, Y ≥ 2020 | Include 8 in 2020, reject 7 in 2019. |
| B056 | Both badges have to be green | שני התגים חייבים להיות ירוקים | Seller green AND Car green | Include green pair, exclude either yellow. |
| B057 | Green Car badge, any Seller badge | תג רכב ירוק, לא משנה מה הצבע של תג המוכר | Car green | Allow red Seller with green Car, reject reverse. |
| B058 | Green Seller badge and no red badges | תג מוכר ירוק ובלי תגים אדומים | Seller green, Car non-red | Allow grey Car, reject red Car or grey Seller. |
| B059 | No red badges on a Toyota | טויוטה בלי תגים אדומים | Toyota, both badges non-red | Allow two grey badges, exclude either red. Paint irrelevant. |
| B060 | First owner, green Car badge, up to 55K | יד ראשונה, תג רכב ירוק, עד 55 אלף שקל | O = 1, Car green, P ≤ 55000 | Accept all three at cap, reject unknown O even with both green. |

## 07 · Preferences, slang and mixed scripts

| ID | English | עברית | Shared expectation | Include / exclude probe |
|---|---|---|---|---|
| B061 | Preferably hybrid, automatic under 70K | אוטומטית בפחות מ־70 אלף, עדיף היברידית | Automatic, P < 70000. Prefer hybrid. | Rank hybrid ahead of conventional automatic, exclude manual hybrid. |
| B062 | Ideally a Toyota, but any make works if it seats at least five | עדיף טויוטה אבל כל יצרן הולך, העיקר לפחות חמישה מקומות | S ≥ 5. Prefer Toyota. | Boost Toyota, retain other makes, reject four-seat Toyota. |
| B063 | Up to 90 grand, ideally under 75 | עד 90 אלף שקל, עדיף פחות מ־75 אלף | P ≤ 90000. Prefer P < 75000. | Boost 74999, retain 75000 through 90000, exclude 90001. |
| B064 | I’d rather avoid diesel, but it has to be manual | מעדיף להימנע מדיזל, אבל חייב גיר ידני | Manual. Prefer non-diesel. | Boost known non-diesel, retain manual diesel, exclude automatic. |
| B065 | An SUV, preferably first hand, ideally with both badges green | ג׳יפון, עדיף יד ראשונה ועדיף ששני התגים יהיו ירוקים | SUV. Prefer O = 1 and independently both green. | Reward each preference, keep unknown O and non-green SUVs, exclude sedans. |
| B066 | Something fun to drive would be nice, as long as it’s automatic | חייב אוטומט, עדיף משהו שכיף לנהוג בו | Automatic. Prefer reviewed performance versions, then known horsepower (063C, ADR 016; was: Prefer driving enjoyment if supported). | Keep all automatics eligible, with yes, no or unknown performance evidence; never a manual. Disclose the applied performance preference, no sports gate (was: disclose unavailable preference). |
| B067 | Looking for a stick shift, max 40 grand, ideally a hatch | מחפש גיר רגיל, גג 40 אלף שקל, עדיף האצ׳בק | Manual, P ≤ 40000. Prefer hatchback. | Boost manual hatch, retain manual sedan, reject automatic hatch. |
| B068 | A ג׳יפון from 2021 or later, up to ₪85K | מחפש SUV מ־2021 ומעלה עד 85K ש״ח | SUV, Y ≥ 2021, P ≤ 85000 | Include 2021 at cap, exclude 2020. No Jeep make filter. |
| B069 | Toyota קורולה, automatic, עד יד 2 | מחפש Toyota Corolla אוטומטית עד יד 2 | Toyota Corolla, automatic, 1 ≤ O ≤ 2 | Accept O 1 or 2, reject manual or third hand. |
| B070 | VW Golf, no GTI, preferably a diesel | פולקסווגן גולף בלי GTI, עדיף דיזל | Volkswagen Golf, non-GTI. Prefer diesel. | Boost diesel, retain petrol non-GTI, exclude GTI and unknown trim. |

## 08 · Evidence limits

For this group assume no approved evidence for the requested qualitative label, historical guarantee or external cost. Revisit these expectations after the evidence audit. A suggested replacement needs the buyer’s agreement. B072 is the exception: changed 12 Dec 2026, Tomer: family means at least 5 seats, no question.

| ID | English | עברית | Shared expectation | Include / exclude probe |
|---|---|---|---|---|
| B071 | Reliable and safe | אמין ובטיחותי | Explain both evidence gaps. Invite specific reliability and safety criteria. | Offer a named safety feature, never infer either quality from badges. |
| B072 | A family car under 80K | משפחתית בפחות מ־80 אלף שקל | Search at once with S ≥ 5 and P < 80000. No question and no choices. A notice says family was read as at least 5 seats. | Include 5 and 7 seats under 80000, exclude 4 seats and P = 80000. Add no body type. A stated seat count replaces the 5. |
| B073 | A city car that’s automatic | רכב עירוני אוטומטי | Explain city label gap. Keep automatic. Invite size criterion. | Offer a body choice, a hatchback alone cannot prove suitability. |
| B074 | Luxury cars only, from 2022 onwards | רק רכבי יוקרה משנת 2022 ומעלה | Explain luxury label gap. Keep Y ≥ 2022. Invite makes or trims. | Accept buyer-selected trims on revision, never infer luxury from price. |
| B075 | A fuel-efficient petrol car | רכב בנזין חסכוני בדלק | Explain economy gap. Keep petrol. Invite a consumption limit if documented. | Require comparable consumption evidence, never infer from displacement. |
| B076 | Must be fun to drive and manual | חייב להיות כיף לנהוג בו ועם גיר ידני | Explain enjoyment gap. Keep manual. Invite named models. | Offer model choice, never substitute sports or horsepower. |
| B077 | I need a car that’s never been in an accident | חייב רכב שלא עבר תאונה אף פעם | Explain inability to establish lifetime absence. Offer documented history review. | Distinguish no record from no accident, reject green badge as proof. |
| B078 | A Toyota guaranteed to need no repairs for two years | טויוטה שבטוח לא תצטרך תיקונים בשנתיים הקרובות | Explain future repairs cannot be guaranteed. Keep Toyota. Invite documented maintenance criteria. | Allow review of records, reject model statistics as individual guarantee. |
| B079 | Insurance must cost me less than ₪3,000 a year | הביטוח חייב לעלות לי פחות מ־3,000 שקל בשנה | Explain missing personal insurance quote. Invite vehicle budget instead. | Retain annual cost meaning, never apply P < 3000. |
| B080 | I need to win the auction for no more than ₪60,000 | אני חייב לזכות במכרז בלא יותר מ־60 אלף שקל | Explain final price cannot be promised. Offer P ≤ 60000. | Apply current cap only after consent, never promise a win. |

## 09 · Clarifications and edits

Each intermediate question follows Ask. Check each turn before the next action. Proposed edit behavior replaces only the named condition. A fresh search clears all earlier context.

| ID | English | עברית | Shared expectation | Include / exclude probe |
|---|---|---|---|---|
| B081 | SUV 100 → Yes, up to a hundred thousand shekels | ג׳יפון 100 ← כן, עד מאה אלף שקל | Ask as B011, then SUV, P ≤ 100000 | Include SUV at cap, reject 100001. No literal 100 cap. |
| B082 | SUV 100 → I meant up to 100,000 km driven | ג׳יפון 100 ← התכוונתי עד 100 אלף ק״מ על השעון | Ask as B011, then SUV, D ≤ 100000 | Allow higher prices, exclude D 100001. |
| B083 | Sports car up to 300 miles → On the clock | רכב ספורט עד 300 מייל ← על השעון | Ask as B012, then sports, D ≤ 482 | Include qualifying 482, exclude 483 and ordinary models. |
| B084 | Sports car up to 300 miles → Driving range | רכב ספורט עד 300 מייל ← טווח נסיעה | Ask as B012, then sports, R ≤ 482 | Allow high D, exclude R 483 and unknown R. |
| B085 | SUV 100 → [New search] Manual Honda | ג׳יפון 100 ← [חיפוש חדש] הונדה ידנית | Ask as B011, then Honda, manual | Include manual non-SUV, exclude automatic. No pending number. |
| B086 | Automatic Toyota up to 80K → Make that 70K | טויוטה אוטומטית עד 80 אלף שקל ← בעצם עד 70 אלף | Toyota, automatic, P ≤ 80000 → replace cap with 70000 | 75000 leaves eligibility, manual stays out. |
| B087 | Diesel SUV under 90K → [Remove diesel] | ג׳יפון דיזל בפחות מ־90 אלף שקל ← [הסרת דיזל] | SUV, diesel, P < 90000 → drop fuel only | Petrol SUV below cap enters, sedan and 90000 stay out. |
| B088 | Diesel SUV under 90K → [Remove SUV] | ג׳יפון דיזל בפחות מ־90 אלף שקל ← [הסרת ג׳יפון] | SUV, diesel, P < 90000 → drop body only | Diesel sedan below cap enters, petrol SUV stays out. |
| B089 | Toyota or Kia, up to 65K → Actually just Kia, preferably hybrid | טויוטה או קיה עד 65 אלף שקל ← בעצם רק קיה, עדיף היברידית | (Toyota OR Kia), P ≤ 65000 → Kia only, same cap. Prefer hybrid. | Remove Toyota, boost hybrid Kia, retain petrol Kia under cap. |
| B090 | Manual only, automatic only → Sorry, manual only | רק ידני, רק אוטומט ← סליחה, רק ידני | Ask which gearbox is required, then manual | No union while waiting, exclude automatic after reply. |

## 10 · Empty results, ranking and repeated searches

These are conditional retrieval checks. Select a real snapshot or recorded sequence satisfying each stated precondition. For B091–B095 require no exact matches initially and at least one eligible result after the named relaxation, unless otherwise specified. The proposed offer is one acceptable path. State zero first, show no alternatives as exact and wait for consent.

| ID | English | עברית | Shared expectation | Include / exclude probe |
|---|---|---|---|---|
| B091 | Manual SUV up to 50K → Yes, any gearbox | ג׳יפון ידני עד 50 אלף שקל ← כן, כל גיר מתאים | Zero for SUV, manual, P ≤ 50000. Offer removing manual → SUV, same cap | Admit automatic SUV only after consent, exclude dearer SUVs. |
| B092 | First-hand Toyota under 40K → No, leave it as is | טויוטה יד ראשונה בפחות מ־40 אלף שקל ← לא, תשאיר ככה | Zero for Toyota, O = 1, P < 40000. Offer O ≤ 2 → refusal keeps zero | No second owner or higher price after refusal. |
| B093 | Electric hatchback from 2024 on → Fine, from 2022 | האצ׳בק חשמלית משנת 2024 ומעלה ← בסדר, מ־2022 | Zero for BEV, hatchback, Y ≥ 2024. Offer Y ≥ 2022 → change year only | Allow 2022 BEV hatch, exclude 2021 and hybrids. |
| B094 | A Honda with at least eight seats, under ₪70K | הונדה עם לפחות שמונה מקומות בפחות מ־70 אלף שקל | Zero for Honda, S ≥ 8, P < 70000. Offer removing make. | No other makes yet, no seven-seat or over-budget suggestion in that offer. |
| B095 | Green Car badge and a manual for up to ₪10 | תג רכב ירוק וגיר ידני עד עשרה שקלים | Zero for Car green, manual, P ≤ 10. Require no useful single relaxation. Invite edit. | Keep literal cap, no yellow substitute or invented matches. |
| B096 | Sports cars up to 95K, ideally automatic | רכבי ספורט עד 95 אלף שקל, עדיף אוטומט | Sports, P ≤ 95000. Prefer automatic. Require 1–4 exact, all manual. | Show all available manual matches, no padding with automatic styling trims. |
| B097 | First-hand electric cars up to 130K | חשמליות יד ראשונה עד 130 אלף שקל | BEV, O = 1, P ≤ 130000. Require qualifying car beyond first 200 by unfiltered trust, ≤ 5 exact. | Include deep match, exclude higher-ranked second owners even on ranking failure. |
| B098 | Show me all automatic cars from 2018 on | תראה לי את כל האוטומטיות משנת 2018 ומעלה | Automatic, Y ≥ 2018. Require more than five exact. | Return five eligible, exclude 2017. Compare full eligible sets separately from top five. |
| B099 | Kia up to ₪72,000 → Kia up to ₪72,000 | קיה עד 72 אלף שקל ← קיה עד 72 אלף שקל | Kia, P ≤ 72000 twice. Require an initially eligible opening price and a subsequent bid above cap. | Include before bid, exclude afterwards even on interpretation reuse. |
| B100 | Automatic Mazda under 60K → Automatic Mazda under 60K | מאזדה אוטומטית בפחות מ־60 אלף שקל ← מאזדה אוטומטית בפחות מ־60 אלף שקל | Mazda, automatic, P < 60000 twice. Require an eligible auction ending between requests. | Include while live, exclude at expiry even with identical price and cached interpretation. |

## Review and measurement

Ten groups of ten give 100 paired scenarios and 200 language runs. Count each multi-turn scenario once per language, with a failure on any turn retained against its ID. The nine examples in 048 §3 map in order to B001, B002, B011, B003, B012, B021, B061, B031 and B071.

1. Have a bilingual reviewer sign off intent, operators, negation scope, units, edits and naturalness before freezing. For mixed text use the surrounding request language. Reverse the site locale to check localized removable chips independently of answer language.
2. Score interpretation before retrieval. Compare each language with the shared target including hard versus preferred, alternatives, units and pending state. Compare the two languages directly as well. Agreement on a wrong answer still fails extraction.
3. Freeze the same real inventory, time, prices, evidence and rule versions for both languages. For B099–B100 replay identical before and after snapshots. Use 1 mi = 1.609344 km without rounding before comparison. Require factual match explanations and check each stage against independently reviewed eligible sets.
4. Report by ID, group, stage and language with attempted, passed, failed and blocked counts. Separate ineligible returns from missing eligible candidates, ranking and display truncation. Check identical eligibility across languages and flag differing displayed IDs for review. Record warm p95 separately. Targets from 048 are 100% hard compliance, ≥98% extraction and language agreement, warm p95 < 300 ms.

**Open evidence gaps.** No inventory was inspected or scored. Verify model aliases, drive subtypes, roof and trim evidence, documented range basis, odometer provenance and units, power and engine designations before assigning real positives and negatives. Audit each qualitative label separately, including overlapping labels and stale classifications after rule changes. Confirm real boundary examples, empty sets, scarce matches, candidate depth and auction transitions. Mark unavailable probes blocked with the missing evidence recorded. Never create a listing to fill a gap or count an unexercised check as passed.
