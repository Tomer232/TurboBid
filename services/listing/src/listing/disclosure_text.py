"""Bilingual, quotable descriptions of the public 051 findings."""

from typing import Any

from listing.schemas import BadgeOut, ReasonOut

# Spec 064: the Seller headline of a presentation demo listing's simulated level.
SIMULATED_HEADLINE = "simulated_disclosure"

LABELS = {
    "seller.mileage_contradicts_odometer": (
        "Seller mileage conflicts with odometer photo",
        "הקילומטראז׳ שהמוכר דיווח שונה מתמונת מד המרחק",
    ),
    "seller.licence_colour_mismatch": (
        "Licence colour differs from registry",
        "צבע הרכב ברישיון שונה מהמרשם",
    ),
    "seller.licence_ownership_date_mismatch": (
        "Ownership dates disagree",
        "תאריכי הבעלות אינם תואמים",
    ),
    "seller.basics_earned": (
        "Licence and odometer photo accepted",
        "הרישיון ותמונת מד המרחק התקבלו",
    ),
    "seller.basics_missing": (
        "Licence or odometer evidence incomplete",
        "חסרה ראיה לרישיון או למד המרחק",
    ),
    "seller.service_earned": (
        "Routine service documented in this ownership within 24 months",
        "תועד טיפול בבעלות הנוכחית ב־24 החודשים האחרונים",
    ),
    "seller.service_not_earned": (
        "Recent routine service in this ownership is unverified",
        "לא אומת טיפול אחרון בבעלות הנוכחית",
    ),
    "seller.claims_earned": (
        "Claims evidence meets the coverage threshold",
        "תיעוד התביעות עומד בסף הכיסוי",
    ),
    "seller.claims_not_earned": ("Claims coverage is insufficient", "כיסוי התביעות אינו מספיק"),
    "seller.simulated_disclosure": (
        "Simulated level for a demo listing; no documents were checked",
        "רמה מדומה למודעת הדגמה; לא נבדקו מסמכים",
    ),
    "car.mileage_rollback": ("Later mileage reading is lower", "קריאת מד המרחק המאוחרת נמוכה יותר"),
    "car.total_loss_or_theft": (
        "Total loss or theft claim recorded",
        "תועדה תביעת אובדן מוחלט או גניבה",
    ),
    "car.serious_structural_damage": ("Serious structural damage documented", "תועד נזק מבני חמור"),
    "car.safety_fault": ("Serious safety fault documented", "תועד ליקוי בטיחותי חמור"),
    "car.safety_recall_open": ("Open safety recall", "קריאת בטיחות פתוחה"),
    "car.significant_damage": ("Significant damage repair documented", "תועד תיקון נזק משמעותי"),
    "car.safety_damage_repaired": (
        "Safety damage repaired and inspected",
        "נזק בטיחותי תוקן ונבדק",
    ),
    "car.claim_unresolved": ("Claim recorded, extent unknown", "תועדה תביעה בהיקף לא ידוע"),
    "car.body_repair_unresolved": (
        "Body repair recorded, extent unknown",
        "תועד תיקון מרכב בהיקף לא ידוע",
    ),
    "car.minor_findings": ("Inspection recorded minor findings", "בבדיקה נרשמו ממצאים קלים"),
    "car.missed_service_confirmed": (
        "Seller reports no service since",
        "לדברי המוכר לא בוצע טיפול מאז",
    ),
    "car.history_covered": (
        "No adverse finding in the checked intervals only",
        "לא נמצאו ממצאים חריגים בתקופות שנבדקו בלבד",
    ),
    "car.partial_history": ("Partial vehicle history", "היסטוריית רכב חלקית"),
    "car.registry_only": (
        "Registry alone cannot establish history",
        "המרשם לבדו אינו מספיק לבדיקת ההיסטוריה",
    ),
    "car.cosmetic_repair": ("Cosmetic repair documented", "תועד תיקון קוסמטי"),
    "car.registry_modification": ("Registry modification", "שינוי במרשם"),
    "car.personal_import": ("Personal import", "יבוא אישי"),
    "car.commercial_origin": ("Originally commercial", "מקור מסחרי"),
    "car.service_recall_open": ("Open service campaign", "קריאת שירות פתוחה"),
    "car.inspection_expired": ("No current inspection date", "אין תאריך בדיקה עדכני"),
    "car.station_not_licensed": (
        "Inspection station licence unverified",
        "רישיון מכון הבדיקה לא אומת",
    ),
}
MODIFICATIONS = {
    "flag.tyre_changed": ("Tyre size changed", "שינוי מידת צמיגים"),
    "flag.colour_changed": ("Colour changed", "שינוי צבע"),
    "flag.lpg_added": ("LPG added", "הוספת מערכת גז"),
}


def intervals(parts: list[dict[str, str]]) -> str:
    return ", ".join(f"{part['from']} – {part['to']}" for part in parts)


def description(locale: str, reason: ReasonOut) -> str:
    he = locale == "he"
    p: dict[str, Any] = reason.params
    text = MODIFICATIONS.get(p.get("flag"), LABELS[reason.rule_id])[he]
    if p.get("source") == "vehicle_history":
        text = ("היסטוריית הרכב · " if he else "Vehicle history · ") + text
    if "higher" in p:
        for key in ("higher", "lower"):
            text += f" · {p[key]['date']} ({p[key]['km']} km)"
    elif day := p.get("date") or p.get("latest_visit"):
        text += " " + (day[:7] if p.get("precision") == "month" else day)
    if "covered_days" in p:
        if not p.get("requested"):
            return text + (" · אין תקופה שניתן לבדוק" if he else " · No checkable interval")
        text += (" · תקופה מבוקשת " if he else " · Requested ") + intervals([p["requested"]])
        if p["covered"]:
            text += (" · נבדק " if he else " · Checked ") + intervals(p["covered"])
        if p["uncovered"]:
            text += (" · לא ידוע " if he else " · Unknown ") + intervals(p["uncovered"])
    return text


def heading(locale: str, badge: BadgeOut) -> str:
    if badge.badge == "car":
        return "רכב" if locale == "he" else "Car"
    if badge.headline_code == SIMULATED_HEADLINE:
        level = str(badge.seller_level or "–")
        return (
            f"רמת גילוי מדומה {level} (הדמיה)"
            if locale == "he"
            else f"Simulated seller disclosure {level} (demo)"
        )
    return ("רמת גילוי " if locale == "he" else "Seller disclosure ") + str(
        badge.seller_level or "–"
    )
