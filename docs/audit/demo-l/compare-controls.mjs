// Demo L: compares the controls that rendered (rendered-controls.json, from collect-controls.mjs)
// with the checklist rows in docs/audit/demo-l-controls.md. Every visible control must match a
// row; every row expected on a route must have rendered there. Prints a Markdown report.
//   node docs/audit/demo-l/compare-controls.mjs > docs/audit/demo-l/comparison.md
import { readFileSync } from "node:fs";

const records = JSON.parse(readFileSync(new URL("./rendered-controls.json", import.meta.url), "utf8"));

const LISTING = /^\/(he|en)\/listings\/[0-9a-f-]{36}(#.*)?$/;
const SELLER = /^\/(he|en)\/sell\/[0-9a-f-]{36}$/;

/** One rule per checklist row: true when a rendered control is that row's control. */
const RULES = [
  ["SR12", (c) => /^(See the public page|לדף המודעה כפי שהקונים)/.test(c.name)],
  ["LS13", (c) => LISTING.test(c.href ?? "") && c.region === "chat" && /listings\/[0-9a-f-]{36}/.test(c.finalPath) && !/#question/.test(c.href ?? "")],
  ["LS16", (c) => c.tag === "summary" && /(Registry details for verification|פרטי רישום לאימות)/.test(c.name)],
  ["ER1", (c) => c.region === "other" && /^(Reload|Back)$/.test(c.name)],
  ["SR6", (c) => /^(Check again|Retry check|בדיקה חוזרת|לנסות לבדוק שוב)(: |$)/.test(c.name)],
  ["SR11", (c) => /^(Upload: |העלאה: )/.test(c.name)],
  ["SL9", (c) => /^(Plate number|מספר רכב)/.test(c.name) && c.tag === "input"],
  ["AC3", (c) => /^(Display name|שם לתצוגה)/.test(c.name) && c.tag === "input"],
  ["AC2", (c) => /\/sign-in\?next=/.test(c.href ?? "") && c.region === "main" && /sign-up/.test(c.finalPath)],
  ["H1", (c) => c.href === "#main"],
  ["H2", (c) => c.href === "#chat-bar"],
  ["H3", (c) => c.region === "header" && /^\/(he|en)$/.test(c.href ?? "") && /TurboBid/.test(c.name)],
  ["H4", (c) => c.controls === "main-nav"],
  ["H5", (c) => c.region === "header" && /^\/(he|en)$/.test(c.href ?? "") && /^(Auctions|מכירות)$/.test(c.name)],
  ["H6", (c) => c.region === "header" && /\/sell$/.test(c.href ?? "")],
  ["H7", (c) => c.region === "header" && /status=closed/.test(c.href ?? "")],
  ["H8", (c) => c.region === "header" && /^(English|עברית)$/.test(c.name)],
  ["H9", (c) => c.region === "header" && /\/sign-in/.test(c.href ?? "")],
  ["H10", (c) => c.region === "header" && /notification|התראות|התראה/i.test(c.name) && c.tag !== "div"],
  ["H11", (c) => /^(Close notifications|סגירת ההתראות)$/.test(c.name)],
  ["H12", (c) => /^(Mark all as read|סימון הכול כנקרא)$/.test(c.name)],
  ["H14", (c) => /^(View all notifications|לכל ההתראות)$/.test(c.name)],
  ["H15", (c) => /^(Retry|ניסיון חוזר)$/.test(c.name)],
  ["H16", (c) => c.region === "header" && c.tag === "button" && /Avi Buyer|Dana|Seller|מוכר/i.test(c.name)],
  ["H16", (c) => c.region === "header" && c.tag === "button" && (!c.controls || c.expanded === "true") && c.width <= 200 && !/notification|התראות|תפריט|Menu/.test(c.name)],
  ["H17", (c) => /\/me\/(listings|bids|notifications)$/.test(c.href ?? "") && c.role === "menuitem"],
  ["H18", (c) => c.role === "menuitem" && /^(Sign out|יציאה)$/.test(c.name)],
  ["H21", (c) => /^(Back to all cars|חזרה לכל הרכבים)$/.test(c.name)],
  ["HM1", (c) => /^(Ask the agent|שאלו את הסוכן)$/.test(c.name)],
  ["HM2", (c) => c.href === "#all-auctions"],
  ["HM4", (c) => /^(Show |הצגת )/.test(c.name) && c.tag === "button" && c.width <= 60],
  ["HM5", (c) => /^(Previous car|Next car|הרכב הקודם|הרכב הבא)$/.test(c.name)],
  ["HM7", (c) => /(See all|לכל הרשימה)/.test(c.name)],
  ["HM8", (c) => LISTING.test(c.href ?? "") && c.region === "main" && !/#question/.test(c.href ?? "")],
  ["HM9", (c) => c.controls === "filter-panel"],
  ["HM10", (c) => /^(Apply|החלה|Clear|ניקוי)$/.test(c.name) || /^(Make|Model|From year|To year|Max price|יצרן|דגם|משנת|עד שנת|מחיר מקסימלי)/.test(c.name)],
  ["HM11", (c) => c.controls === "sort-menu" || /^(Best documented|Ending soonest|המתועדות ביותר|מסתיימות בקרוב)$/.test(c.name)],
  ["AC7", (c) => /\/sell$/.test(c.href ?? "") && c.region === "main" && /\/me\/listings/.test(c.finalPath)],
  ["HM13", (c) => /\/sell$/.test(c.href ?? "") && c.region === "main"],
  ["HM15", (c) => /^(Remove filter|הסרת הסינון)/.test(c.name)],
  ["HM16", (c) => /^(Back to all auctions|חזרה לכל המכירות)$/.test(c.name)],
  ["HM18", (c) => /^(Show \d+ more match|הצגת .*נוספ)/.test(c.name)],
  ["CV1", (c) => c.id === "chat-bar-input"],
  ["CV2", (c) => c.region === "chat-bar" && c.type === "submit"],
  ["CV4", (c) => /^(Attach a photo of the plate|צירוף תמונה של לוחית|Attach a document|צירוף מסמך)/.test(c.name) && c.region === "chat-bar"],
  ["CV4", (c) => c.tag === "input" && c.type === "file"],
  ["CV5", (c) => /^(Take a photo|צילום תמונה)$/.test(c.name)],
  ["CV6", (c) => /^(Take photo|צילום|Use photo|שימוש בתמונה|Retake|צילום מחדש|Open device camera|פתיחת מצלמת המכשיר|Attach a file|צירוף קובץ|Cancel|ביטול)$/.test(c.name) && c.region === "dialog"],
  ["CV7", (c) => /^(Close|סגירה)$/.test(c.name) && c.region !== "dialog"],
  ["CV8", (c) => /^(Open conversation|Close conversation|Show chat|Show conversation|פתיחת השיחה|סגירת השיחה|הצגת הצ׳אט|הצגת השיחה)/.test(c.name)],
  ["CV9", (c) => /^(Compare last two cars privately|השוואה פרטית)/.test(c.name)],
  ["CV10", (c) => /^(Hide conversation|הסתרת השיחה)$/.test(c.name)],
  ["CV11", (c) => /^(New conversation|שיחה חדשה)$/.test(c.name)],
  ["CV12", (c) => /^(Show these results|הצגת התוצאות האלה)$/.test(c.name)],
  ["CV13", (c) => /#question-/.test(c.href ?? "")],
  ["CV14", (c) => /^(Chat|Car|Results|צ׳אט|רכב|תוצאות)$/.test(c.name) && c.tag === "button"],
  ["CV15", (c) => /^(Manage your listing|ניהול המודעה שלך|Browse live auctions|למכרזים הפעילים)$/.test(c.name)],
  ["LS1", (c) => /^(Photo \d+ of \d+|תמונה \d+ מתוך \d+)/.test(c.name) && c.tag === "button"],
  ["LS2", (c) => /^(All photos|כל התמונות)/.test(c.name)],
  ["LS3", (c) => /^(Previous photo|Next photo|התמונה הקודמת|התמונה הבאה)$/.test(c.name)],
  ["LS4", (c) => /^(Close the photos|סגירת התמונות)$/.test(c.name)],
  ["LS6", (c) => /^badge-control-/.test(c.id ?? "")],
  ["LS8", (c) => c.tag === "button" && c.expanded !== null && c.region === "main" && /document|מסמ|רישיון|licence|report|דוח|תמונת|photo|odometer|מד/i.test(c.name)],
  ["LS9", (c) => /^(Show \d+ more question|עוד (שאלה אחת|\d+ שאלות))/.test(c.name)],
  ["LS10", (c) => /(more source|Fewer sources|עוד (מקור|\d+ מקורות)|פחות מקורות)/.test(c.name)],
  ["LS11", (c) => /^(Translate|Translating|Show original|תרגום|מתרגם|הצגת המקור)/.test(c.name)],
  ["AU1", (c) => c.controls === "bid-panel" && /\d/.test(c.name) && !/^(Place bid|הגשת הצעה)$/.test(c.name)],
  ["AU2", (c) => /^(Sign in to bid|כניסה כדי להציע)$/.test(c.name)],
  ["AU3", (c) => c.controls === "bid-panel" && /^(Place bid|הגשת הצעה)$/.test(c.name)],
  ["AU5", (c) => c.region === "main" && c.type === "number" && /amount|סכום|הצעה/i.test(c.name) || (c.type === "submit" && /^(Bid|הגשת הצעה)$/.test(c.name))],
  ["AU6", (c) => c.region === "dialog" && /^(Edit|עריכה|Confirm|אישור|Submitting…|שולח…)$/.test(c.name)],
  ["SL9", (c) => c.id !== null && /plate/i.test(c.name + c.id) || /^(Look up|חיפוש)$/.test(c.name) && c.type === "submit" && c.region === "main"],
  ["SL10", (c) => c.region === "main" && ["number", "datetime-local"].includes(c.type) || c.tag === "select"],
  ["SL11", (c) => /^(Write my listing|Write again|כתבו לי את המודעה|לכתוב מחדש|Replace my text|Keep my text)/.test(c.name)],
  ["SL12", (c) => c.role === "tab" || (c.region === "main" && (c.tag === "textarea" || c.type === "text" || c.type === null) && c.tag !== "a" && c.tag !== "button" && /title|description|כותרת|תיאור/i.test(c.name))],
  ["SL13", (c) => /^(Create draft|יצירת טיוטה|Creating|יוצר)/.test(c.name)],
  ["SR1", (c) => /^(Add photos|הוספת תמונות)$/.test(c.name)],
  ["SR2", (c) => /^(Delete |מחיקת )/.test(c.name) && c.region === "main" && !/listing|המודעה/.test(c.name)],
  ["SR5", (c) => /^(Add documents|הוספת מסמכים)$/.test(c.name)],
  ["SR6", (c) => /^(Check again|בדיקה חוזרת)$/.test(c.name)],
  ["SR7", (c) => /^(Refresh checks|רענון הבדיקות)$/.test(c.name)],
  ["SR8", (c) => /^(Send for checks|Submit again|שליחה לבדיקה|שליחה מחדש|Sending|שולח)/.test(c.name)],
  ["SR9", (c) => /^(Upload a document|I don’t have it|Reopen|Proceed with this conflict|העלאת מסמך|אין לי את המסמך|פתיחה מחדש|להמשיך עם הסתירה)$/.test(c.name) || c.type === "radio" || c.type === "checkbox"],
  ["SR10", (c) => /^(Check original photo date|Save mileage|Upload another photo|Use |בדיקת תאריך|שמירת קילומטראז|העלאת תמונה נוספת|שימוש ב)/.test(c.name)],
  ["SR11", (c) => /^(Upload |העלאת )/.test(c.name)],
  ["SR14", (c) => /^(Publish reply|Publish as is|Edit reply|Save reply|Remove|פרסום התשובה|פרסום כפי שהיא|עריכת התשובה|שמירת התשובה|הסרה)$/.test(c.name) || (c.tag === "textarea" && /reply|תשובה/i.test(c.name))],
  ["AC1", (c) => /sign-in/.test(c.finalPath) && (["email", "password"].includes(c.type) || (c.type === "submit"))],
  ["AC2", (c) => /\/sign-up/.test(c.href ?? "")],
  ["AC3", (c) => /sign-up/.test(c.finalPath) && (["email", "password", "text"].includes(c.type) || c.type === "submit")],
  ["AC5", (c) => SELLER.test(c.href ?? "") || /^(Delete|מחיקה)/.test(c.name)],
  ["AC8", (c) => LISTING.test(c.href ?? "") && /\/me\/bids/.test(c.finalPath)],
  ["AC9", (c) => /\/me\/notifications/.test(c.finalPath) && c.tag === "button" && c.expanded !== null],
];

/** Rows each role must see on a route in its initial state. The seller owns every fixture
 * listing, so the live car shows them no question bar and no Place bid (CV15, AU4). */
const GUEST_HOME = ["H1", "H2", "H3", "H8", "H9", "HM1", "HM2", "HM7", "HM8", "HM9", "HM11", "CV1", "CV2", "CV4", "CV5"];
const SIGNED_HOME = ["H1", "H2", "H3", "H8", "H10", "H16", "HM1", "HM2", "HM7", "HM8", "HM9", "HM11", "CV1", "CV2", "CV4", "CV5"];
const EXPECTED = {
  home: { guest: GUEST_HOME, buyer: SIGNED_HOME, seller: SIGNED_HOME },
  "listing-live": {
    guest: ["LS1", "LS6", "LS13", "AU1", "AU2", "CV1", "CV2"],
    buyer: ["LS1", "LS6", "LS13", "AU1", "AU3", "LS11", "CV1", "CV2"],
    seller: ["LS1", "LS6", "LS13", "AU1"],
  },
  "listing-sold": { guest: ["LS1", "AU1"], buyer: ["LS1", "AU1"], seller: ["LS1", "AU1"] },
  sell: { buyer: ["SL9"], seller: ["SL9"] },
  "seller-draft": { seller: ["SR1", "SR5", "SR8"] },
  "seller-live": { seller: ["SR6", "SR12"] },
  "me-listings": { seller: ["AC5"] },
  "sign-in": { guest: ["AC1", "AC2"] },
  unknown: { guest: ["H21"], buyer: ["H21"], seller: ["H21"] },
};

function classify(control, record) {
  const subject = { ...control, finalPath: record.finalPath };
  return RULES.filter(([, matches]) => matches(subject)).map(([id]) => id)[0] ?? null;
}

const unclassified = new Map();
const seen = new Map();
const missing = [];
let total = 0;
for (const record of records) {
  const ids = new Set();
  for (const control of record.controls.filter((item) => item.visible)) {
    total += 1;
    const id = classify(control, record);
    if (id) {
      ids.add(id);
      seen.set(id, (seen.get(id) ?? 0) + 1);
      continue;
    }
    const key = `${record.route}/${record.state} · ${control.region} · ${control.tag}${control.type ? `[${control.type}]` : ""} · “${control.name}” ${control.href ?? ""}`;
    const entry = unclassified.get(key) ?? { count: 0, example: `${record.role} ${record.locale} ${record.width}` };
    entry.count += 1;
    unclassified.set(key, entry);
  }
  if (record.state !== "initial") continue;
  for (const id of EXPECTED[record.route]?.[record.role] ?? []) {
    if (!ids.has(id)) missing.push(`${id} on ${record.route} · ${record.role} ${record.locale} ${record.width}`);
  }
}

const out = [];
out.push(`Records: ${records.length} page states · visible controls: ${total} · classified: ${total - [...unclassified.values()].reduce((sum, entry) => sum + entry.count, 0)}`);
out.push("");
out.push("### Unclassified visible controls");
out.push(unclassified.size === 0 ? "None." : "");
for (const [key, entry] of [...unclassified].sort((a, b) => b[1].count - a[1].count)) out.push(`- ${entry.count}× ${key} (e.g. ${entry.example})`);
out.push("");
out.push("### Expected rows that did not render");
out.push(missing.length === 0 ? "None." : missing.map((line) => `- ${line}`).join("\n"));
out.push("");
out.push("### Rows seen (visible occurrences)");
out.push([...seen].sort().map(([id, count]) => `${id} ${count}`).join(" · "));
out.push("");

out.push("### Visible controls per route and role (initial state, HE / EN at 390 and 1366 px)");
out.push("| Route | Role | HE 390 | EN 390 | HE 1366 | EN 1366 | HTTP | Final path |");
out.push("|---|---|---|---|---|---|---|---|");
const initial = records.filter((record) => record.state === "initial");
const countOf = (route, role, locale, width) => {
  const record = initial.find((item) => item.route === route && item.role === role && item.locale === locale && item.width === width);
  return record ? record.controls.filter((control) => control.visible).length : "–";
};
for (const route of [...new Set(initial.map((record) => record.route))]) {
  for (const role of ["guest", "buyer", "seller"]) {
    const sample = initial.find((item) => item.route === route && item.role === role && item.locale === "en" && item.width === 1366);
    out.push(`| ${route} | ${role} | ${countOf(route, role, "he", 390)} | ${countOf(route, role, "en", 390)} | ${countOf(route, role, "he", 1366)} | ${countOf(route, role, "en", 1366)} | ${sample?.status ?? "–"} | ${(sample?.finalPath ?? "–").replace(/[0-9a-f-]{36}/, "{id}")} |`);
  }
}
out.push("");

out.push("### Clicked states");
out.push("| Route / state | Role | Locale | Width | Result |");
out.push("|---|---|---|---|---|");
for (const record of records.filter((item) => item.state !== "initial")) {
  const result = record.actError ? `not reachable: ${record.actError.replace(/\|/g, "/").slice(0, 90)}` : `${record.controls.filter((control) => control.visible).length} visible controls`;
  out.push(`| ${record.route} / ${record.state} | ${record.role} | ${record.locale} | ${record.width} | ${result} |`);
}
out.push("");

out.push("### Sideways overflow (scrollWidth − clientWidth > 0)");
const overflow = records.filter((record) => record.sidewaysOverflowPx > 0);
out.push(overflow.length === 0 ? "None." : overflow.map((record) => `- ${record.route}/${record.state} · ${record.role} ${record.locale} ${record.width}: ${record.sidewaysOverflowPx}px`).join("\n"));
out.push("");

out.push("### Console errors");
const errors = new Map();
for (const record of records) {
  for (const text of record.consoleErrors) {
    const key = `${record.route}/${record.state} · ${text.replace(/[0-9a-f-]{36}/g, "{id}").slice(0, 140)}`;
    errors.set(key, (errors.get(key) ?? 0) + 1);
  }
}
out.push(errors.size === 0 ? "None." : [...errors].map(([key, count]) => `- ${count}× ${key}`).join("\n"));
out.push("");

out.push("### Visible targets under 44×44 CSS px at 390 px, by checklist row");
out.push("Smallest box per row across both locales. Under 40 px is marked; 40–43 px is a near miss. A card title link that stretches over its card (HM8, LS13) is measured as the text box, so it is listed but its real target is the card.");
out.push("");
out.push("| Row | Smallest | Example name | Pages |");
out.push("|---|---|---|---|");
const small = new Map();
for (const record of records.filter((item) => item.width === 390)) {
  for (const control of record.controls) {
    if (!control.visible || (control.width >= 44 && control.height >= 44)) continue;
    const id = classify(control, record) ?? "?";
    const entry = small.get(id) ?? { width: 999, height: 999, name: "", pages: 0 };
    if (Math.min(control.width, control.height) < Math.min(entry.width, entry.height)) Object.assign(entry, { width: control.width, height: control.height, name: control.name.slice(0, 50) });
    entry.pages += 1;
    small.set(id, entry);
  }
}
for (const [id, entry] of [...small].sort((a, b) => Math.min(a[1].width, a[1].height) - Math.min(b[1].width, b[1].height))) {
  const mark = Math.min(entry.width, entry.height) < 40 ? " **under 40**" : "";
  out.push(`| ${id} | ${entry.width}×${entry.height}${mark} | ${entry.name} | ${entry.pages} |`);
}
process.stdout.write(out.join("\n") + "\n");
