# 063 · Field inventory and permitted use

[Ministry catalog](https://data.gov.il/api/3/action/datastore_search?resource_id=142afde2-6228-49f9-8a29-9b6c3a0cbe40&limit=0), sampled 14 December 2026. The audit covered 103,013 variant-year rows, 95 headers and 103,013 distinct raw four-part keys. These counts are historical context, never test constants for later imports. Preserve case. Numbers below are documentation references. Bind by source name.

| Policy | Allowed use |
|---|---|
| I | Internal provenance or join only. Explain the term if asked. Route raw equipment codes to the normalized count. Never expose internal row IDs. |
| T | Named category, exact canonical value or approved set, existing typed filters first. Source-of-installation questions require the paired equipment fact. |
| N | Validated whole number with inclusive comparisons. Use existing bounds and units below. |
| B | Catalog equipment flag. Strict 1 or 0 only, plus unknown. Distinguish a catalog negative from a missing record. |
| R | Report only with source, test regime and caveat. No ordering, cross-standard comparisons or eligibility. If a unit or interpretation is unknown, say so. |

| # | Exact source | English | עברית | Policy |
|---:|---|---|---|---|
| 1 | `_id` | Source row ID | מזהה שורה | I |
| 2 | `sug_degem` | Vehicle type | סוג דגם | T |
| 3 | `tozeret_cd` | Make code | קוד תוצר | I |
| 4 | `tozeret_nm` | Manufacturer label | שם תוצר | T |
| 5 | `tozeret_eretz_nm` | Country of manufacture | ארץ ייצור | T |
| 6 | `tozar` | Brand | מותג | T |
| 7 | `degem_cd` | Model code | קוד דגם | I |
| 8 | `degem_nm` | Model designation | דגם טכני | T |
| 9 | `shnat_yitzur` | Manufacture year | שנת ייצור | N |
| 10 | `kvuzat_agra_cd` | Fee group | קבוצת אגרה | T |
| 11 | `nefah_manoa` | Engine displacement | נפח מנוע | N |
| 12 | `mishkal_kolel` | Maximum gross weight | משקל כולל מותר | N |
| 13 | `gova` | Reported height | גובה | R |
| 14 | `hanaa_cd` | Drive configuration code | קוד הנעה | I |
| 15 | `hanaa_nm` | Drive configuration e.g. 4x4 | תצורת הנעה | T |
| 16 | `mazgan_ind` | Air conditioning | מזגן | B |
| 17 | `abs_ind` | ABS | מערכת למניעת נעילת גלגלים | B |
| 18 | `kariot_avir_source` | Original airbag entry | רישום מקורי של כריות אוויר | I |
| 19 | `mispar_kariot_avir` | Airbag count | מספר כריות אוויר | N |
| 20 | `hege_koah_ind` | Power steering | הגה כוח | B |
| 21 | `automatic_ind` | Automatic gearbox | גיר אוטומטי | B |
| 22 | `halonot_hashmal_source` | Original power window entry | רישום מקורי של חלונות חשמל | I |
| 23 | `mispar_halonot_hashmal` | Power window count | מספר חלונות חשמל | N |
| 24 | `halon_bagg_ind` | Sunroof (roof window) | חלון בגג | B |
| 25 | `galgaley_sagsoget_kala_ind` | Alloy wheels | חישוקי סגסוגת קלה | B |
| 26 | `argaz_ind` | Cargo box | ארגז מטען | B |
| 27 | `merkav` | Body style | מרכב | T |
| 28 | `ramat_gimur` | Trim | רמת גימור | T |
| 29 | `delek_cd` | Fuel code | קוד דלק | I |
| 30 | `delek_nm` | Fuel name | סוג דלק | T |
| 31 | `mispar_dlatot` | Door count | מספר דלתות | N |
| 32 | `koah_sus` | Horsepower | כוח סוס | N |
| 33 | `mispar_moshavim` | Seat count | מספר מושבים | N |
| 34 | `bakarat_yatzivut_ind` | Stability control | בקרת יציבות | B |
| 35 | `kosher_grira_im_blamim` | Braked towing capacity | כושר גרירה עם בלמים | N |
| 36 | `kosher_grira_bli_blamim` | Unbraked towing capacity | כושר גרירה ללא בלמים | N |
| 37 | `sug_tkina_cd` | Approval standard code | קוד תקינה | I |
| 38 | `sug_tkina_nm` | Approval standard | סוג תקינה | T |
| 39 | `sug_mamir_cd` | Converter code | קוד ממיר | I |
| 40 | `sug_mamir_nm` | Converter type | סוג ממיר | T |
| 41 | `technologiat_hanaa_cd` | Propulsion code | קוד טכנולוגיית הנעה | I |
| 42 | `technologiat_hanaa_nm` | Propulsion technology | טכנולוגיית הנעה | T |
| 43 | `kamut_CO2` | Reported CO2 emissions | פליטת CO2 | R |
| 44 | `kamut_NOX` | Reported NOx emissions | פליטת NOx | R |
| 45 | `kamut_PM10` | Reported PM10 emissions | פליטת PM10 | R |
| 46 | `kamut_HC` | Reported HC emissions | פליטת HC | R |
| 47 | `kamut_HC_NOX` | Reported HC + NOx emissions | פליטת HC + NOx | R |
| 48 | `kamut_CO` | Reported CO emissions | פליטת CO | R |
| 49 | `kamut_CO2_city` | Reported CO2 emissions city | פליטת CO2 בעיר | R |
| 50 | `kamut_NOX_city` | Reported NOx emissions city | פליטת NOx בעיר | R |
| 51 | `kamut_PM10_city` | Reported PM10 emissions city | פליטת PM10 בעיר | R |
| 52 | `kamut_HC_city` | Reported HC emissions city | פליטת HC בעיר | R |
| 53 | `kamut_CO_city` | Reported CO emissions city | פליטת CO בעיר | R |
| 54 | `kamut_CO2_hway` | Reported CO2 emissions highway | פליטת CO2 בכביש בין עירוני | R |
| 55 | `kamut_NOX_hway` | Reported NOx emissions highway | פליטת NOx בכביש בין עירוני | R |
| 56 | `kamut_PM10_hway` | Reported PM10 emissions highway | פליטת PM10 בכביש בין עירוני | R |
| 57 | `kamut_HC_hway` | Reported HC emissions highway | פליטת HC בכביש בין עירוני | R |
| 58 | `kamut_CO_hway` | Reported CO emissions highway | פליטת CO בכביש בין עירוני | R |
| 59 | `madad_yarok` | Green index | מדד ירוק | R |
| 60 | `kvutzat_zihum` | Pollution group | קבוצת זיהום | N |
| 61 | `bakarat_stiya_menativ_ind` | Lane departure warning | התרעה על סטייה מנתיב | B |
| 62 | `bakarat_stiya_menativ_makor_hatkana` | Lane warning installation source | מקור התקנת התרעת סטייה | T |
| 63 | `nitur_merhak_milfanim_ind` | Following distance monitor | ניטור מרחק מלפנים | B |
| 64 | `nitur_merhak_milfanim_makor_hatkana` | Distance monitor installation source | מקור התקנת ניטור מרחק | T |
| 65 | `zihuy_beshetah_nistar_ind` | Blind spot detection | זיהוי שטח מת | B |
| 66 | `bakarat_shyut_adaptivit_ind` | Adaptive cruise control | בקרת שיוט אדפטיבית | B |
| 67 | `zihuy_holchey_regel_ind` | Pedestrian detection | זיהוי הולכי רגל | B |
| 68 | `zihuy_holchey_regel_makor_hatkana` | Pedestrian detection installation source | מקור התקנת זיהוי הולכי רגל | T |
| 69 | `maarechet_ezer_labalam_ind` | Brake assist | סיוע בבלימה | B |
| 70 | `matzlemat_reverse_ind` | Reverse camera | מצלמת רוורס | B |
| 71 | `hayshaney_lahatz_avir_batzmigim_ind` | Tyre pressure monitoring | ניטור לחץ אוויר בצמיגים | B |
| 72 | `hayshaney_hagorot_ind` | Seat belt sensors | חיישני חגורות | B |
| 73 | `nikud_betihut` | Safety points | ניקוד בטיחות | R |
| 74 | `ramat_eivzur_betihuty` | Safety equipment level | רמת אבזור בטיחותי | N |
| 75 | `teura_automatit_benesiya_kadima_ind` | Automatic forward lighting | תאורה אוטומטית בנסיעה קדימה | B |
| 76 | `shlita_automatit_beorot_gvohim_ind` | Automatic high beams | אורות גבוהים אוטומטיים | B |
| 77 | `shlita_automatit_beorot_gvohim_makor_hatkana` | High beam installation source | מקור התקנת בקרת אורות גבוהים | T |
| 78 | `zihuy_matzav_hitkarvut_mesukenet_ind` | Forward collision warning | התרעה על סכנת התנגשות מלפנים | B |
| 79 | `zihuy_tamrurey_tnua_ind` | Traffic sign recognition | זיהוי תמרורים | B |
| 80 | `zihuy_rechev_do_galgali` | Two wheeler detection | זיהוי רכב דו גלגלי | B |
| 81 | `zihuy_tamrurey_tnua_makor_hatkana` | Sign recognition installation source | מקור התקנת זיהוי תמרורים | T |
| 82 | `CO2_WLTP` | WLTP CO2 | פליטת CO2 לפי WLTP | R |
| 83 | `HC_WLTP` | WLTP HC | פליטת HC לפי WLTP | R |
| 84 | `PM_WLTP` | WLTP PM | פליטת PM לפי WLTP | R |
| 85 | `NOX_WLTP` | WLTP NOx | פליטת NOx לפי WLTP | R |
| 86 | `CO_WLTP` | WLTP CO | פליטת CO לפי WLTP | R |
| 87 | `CO2_WLTP_NEDC` | WLTP CO2 converted to NEDC | פליטת CO2 בהמרה לתקן NEDC | R |
| 88 | `bakarat_stiya_activ_s` | Active lane keeping | שמירה אקטיבית על נתיב | B |
| 89 | `blima_otomatit_nesia_leahor` | Automatic reverse braking | בלימה אוטומטית בנסיעה לאחור | B |
| 90 | `bakarat_mehirut_isa` | Intelligent speed assistance | בקרת מהירות חכמה | B |
| 91 | `blimat_hirum_lifnei_holhei_regel_ofanaim` | Pedestrian and cyclist emergency braking | בלימת חירום להולכי רגל ורוכבי אופניים | B |
| 92 | `hitnagshut_cad_shetah_met` | Blind spot collision intervention | מניעת התנגשות צד בשטח מת | B |
| 93 | `alco_lock` | Alcohol interlock indicator | סימון אלקולוק | R |
| 94 | `dg_metach_solela` | Reported battery voltage | מתח סוללה | R |
| 95 | `kinuy_mishari` | Commercial model name | כינוי מסחרי | T |

## Interpretation rules shared by Ask and Find

- 2 P = פרטי, M = מסחרי. Vehicle classification cannot establish ownership. 3 identifies the manufacturer/origin combination. 5 is manufacturing country, distinct from brand origin. 8 is a technical designation. Use 95 for Polo or Q3 and 28 for GTI. 9 is manufacture year. 10 is a group, never a fee amount.
- 11 cc, 12 kg gross, 19/23/31/33 counts, 32 hp, 35/36 kg, 60 and 74 ordinal groups. No curb weight, acceleration, fuel use or crash score follows. For 13, no populated P rows in this snapshot. No unit conversion without verification. 15 accepts observed configurations such as 4X4, never infer front/rear drive from 4X2. Use 30 and 42 together under 048 fuel rules.
- 18 and 22 include letter codes. Use 19 and 23. Reject negative counts. Zero seats, doors, power, gross weight or towing capacity cannot establish a useful capacity. Zero engine displacement does not establish EV status. Treat zero counts without corroboration as unknown. Preserve valid 0 flags. Ignore blank and explicit unknown codes including לא ידוע קוד 0. Never treat a missing flag as 0.
- 24 sunroof, roof window, moonroof, גג שמש, חלון בגג, סאנרוף, סאן רוף. Opening mechanism, glass area and panoramic roof are separate claims. גג נפתח is ambiguous between roof window and convertible in isolation. Clarify unless context resolves it. No generic roof match.
- 43–58 and 82–87 keep pollutant, driving cycle, reporting standard and original precision separate. 59/60 are environmental measures. No conversion to fuel cost. 62→61, 64→63, 68→67, 77→76, 81→79 require positive paired evidence. יצרן = manufacturer, מקומי = local installation. 73/74 are equipment ratings only.
- 61 warning differs from 88 steering assistance. 65 detection differs from 92 intervention. 69 assist differs from 91 emergency braking. 70 camera differs from 89 automatic reverse braking. 75 differs from 76 high beams. 78 warning cannot establish automatic braking. 93 reports a flag only, installation versus preparation unresolved. 94 volts, reject 0.01 as implausible, never infer capacity, range or battery health. Battery type may be unknown.
- Keep emitted case and precision in citations. For uncommon R fields with no verified unit, quote only the raw catalog value with an explicit unit caveat. No derived conversions. References for interpretation: [identity](https://www.carlab.co.il/plate/guides/model-identity), [equipment](https://www.carlab.co.il/plate/guides/equipment), [safety](https://www.carlab.co.il/plate/guides/safety-systems), [emissions](https://www.carlab.co.il/plate/guides/emissions), [powertrain](https://www.carlab.co.il/plate/guides/fuel-and-powertrain).
