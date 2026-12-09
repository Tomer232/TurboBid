/** TB-13: rule labels for unit tests while the shared catalogues are being built in 037b. */
export const BADGE_RULE_LABELS = {
  en: {
    seller: {
      complete: "Disclosure complete from {from} to {to}",
      no_licence: "No vehicle licence uploaded",
      licence_incomplete: "The licence does not confirm model year {year}",
      no_service_records: "No service records from {from} to {to}",
      claims_not_covered: "Claims history incomplete from {from} to {to}",
      mileage_unverified: "The {mileage} km mileage is the seller's word only",
    },
    car: {
      clean: "No claims from {from} to {to}",
      claims_found: "Insurance claims found",
      service_recall_open: "Open service campaign",
      commercial_origin: "First used as leasing, rental, driving school or fleet car",
      not_enough_shown: "Evidence from {from} to {to} is incomplete",
    },
  },
  he: {
    seller: {
      complete: "כל האסמכתאות הוצגו מ־{from} עד {to}",
      no_licence: "לא הועלה רישיון רכב",
      licence_incomplete: "רישיון הרכב אינו מאמת את שנת הדגם {year}",
      no_service_records: "אין תיעוד טיפולים מ־{from} עד {to}",
      claims_not_covered: "היסטוריית התביעות חלקית מ־{from} עד {to}",
      mileage_unverified: "הקילומטראז׳ שהוזן, {mileage} ק״מ, הוא לפי דברי המוכר בלבד",
    },
    car: {
      clean: "אין תביעות מ־{from} עד {to}",
      claims_found: "נמצאו תביעות ביטוח",
      service_recall_open: "קריאת שירות פתוחה",
      commercial_origin: "שימוש ראשון בליסינג, השכרה, לימוד נהיגה או צי רכב",
      not_enough_shown: "המידע מ־{from} עד {to} חלקי",
    },
  },
};
