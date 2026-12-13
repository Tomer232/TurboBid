// Demo L: compares the controls that rendered (rendered-controls.json, from collect-controls.mjs)
// with the checklist rows in docs/audit/demo-l-controls.md and prints a Markdown report.
//   node docs/audit/demo-l/compare-controls.mjs > docs/audit/demo-l/comparison.md
//   node docs/audit/demo-l/compare-controls.mjs path/to/rendered-controls.json [supplement.json …] > comparison.md
//
// The first file is the baseline run (654 records at 906bfb1). Any further files are supplements
// from `collect-controls.mjs --supplement`: states a plain load cannot reach. Their records feed
// the row coverage and their own presence assertions, and are counted apart so the baseline
// denominators stay as they were. A state with no record is reported as not observed, never as
// a pass.
//
// Every rule below names one checklist row. A control is "matched" when exactly one row's rule
// accepts it, "ambiguous" when two or more rows' rules accept it (it is then credited to none),
// and "unmatched" when none does. Rule order does not matter. A rule marked `uncertain` is a
// best-fit mapping the inventory does not state outright; the report lists those separately.
// The report is deterministic: it depends only on the two input files.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

const baselinePath = process.argv[2] ?? new URL("./rendered-controls.json", import.meta.url);
const supplementPaths = process.argv.slice(3);
const inputs = []; // { set, file, sha256 }, so a reader can check which records produced the report
function readRecords(path, set) {
  const bytes = readFileSync(path);
  inputs.push({ set, file: basename(path instanceof URL ? fileURLToPath(path) : path), sha256: createHash("sha256").update(bytes).digest("hex") });
  return JSON.parse(bytes.toString("utf8")).map((record) => ({ ...record, set }));
}
const baselineRecords = readRecords(baselinePath, "baseline");
const supplementRecords = supplementPaths.flatMap((path) => readRecords(path, "supplement"));
const records = [...baselineRecords, ...supplementRecords];
const isBaseline = (record) => record.set === "baseline";
const inventoryText = readFileSync(new URL("../demo-l-controls.md", import.meta.url), "utf8");

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const ROLE_LETTER = { guest: "G", buyer: "B", seller: "S" };

/** Row ID → roles letters (or null when the table has no Roles column), from the inventory. */
function parseInventory(text) {
  const rows = new Map();
  const body = text.slice(text.indexOf("## Inventory"), text.indexOf("## Rendered versus checklist"));
  for (const line of body.split("\n")) {
    const cells = line.split("|").map((cell) => cell.trim());
    if (!/^[A-Z]{1,2}\d+$/.test(cells[1] ?? "")) continue;
    const roles = /^[GBSL ]+$/.test(cells[3] ?? "") ? cells[3].replace(/ /g, "") : null;
    rows.set(cells[1], { roles });
  }
  return rows;
}
const inventory = parseInventory(inventoryText);

/** Locale-free path of a URL or href: "/listings/{id}", "/sell", "/" … without query or hash. */
function pageOf(url) {
  if (!url || !url.startsWith("/")) return null;
  return url.replace(/^\/(he|en)(?=\/|\?|#|$)/, "").replace(UUID, "{id}").replace(/[?#].*$/, "") || "/";
}

/** The fields every rule reads, derived once per control. */
function subjectOf(control, index, record) {
  const previous = record.controls[index - 1];
  return {
    ...control,
    page: pageOf(record.finalPath),
    target: pageOf(control.href),
    query: control.href?.match(/\?[^#]*/)?.[0] ?? "",
    previousHref: previous?.href ?? null,
  };
}

const isListingLink = (c) => c.tag === "a" && c.target === "/listings/{id}" && !/#question-/.test(c.href ?? "");
const isLanguageSwitch = (c) => c.region === "header" && c.tag === "a" && /^(English|עברית)$/.test(c.name);
const onHome = (c) => c.page === "/";
const onListing = (c) => c.page === "/listings/{id}";
const onSellerPage = (c) => c.page === "/sell/{id}";
const ASK_THE_AGENT = /^(Ask the agent|שאלו את הסוכן)$/;

// The masthead cover link carries data-listing (Masthead.tsx). Records from collectors before
// that attribute was recorded fall back to DOM order: the cover is the element right after the
// masthead's "Browse auctions" anchor.
function isMastheadCover(c) {
  if (c.dataAttributes) return c.dataAttributes.includes("data-listing");
  return c.previousHref === "#all-auctions";
}

/** One entry per checklist row the collector can see. */
const RULES = [
  // Entry and header
  { id: "H1", match: (c) => c.href === "#main" },
  { id: "H2", match: (c) => c.href === "#chat-bar" },
  { id: "H3", match: (c) => c.region === "header" && c.tag === "a" && /TurboBid/.test(c.name) },
  { id: "H4", match: (c) => c.controls === "main-nav" },
  { id: "H5", match: (c) => c.region === "header" && c.target === "/" && /^(Auctions|מכירות)$/.test(c.name) },
  { id: "H6", match: (c) => c.region === "header" && c.target === "/sell" && !isLanguageSwitch(c) },
  { id: "H7", match: (c) => c.region === "header" && /status=closed/.test(c.query) && !isLanguageSwitch(c) },
  { id: "H8", match: isLanguageSwitch },
  { id: "H9", match: (c) => c.region === "header" && c.target === "/sign-in" && !isLanguageSwitch(c) },
  { id: "H10", match: (c) => c.region === "header" && c.tag === "button" && !/^radix-/.test(c.id ?? "") && /notification|התראות|התראה/i.test(c.name) },
  { id: "H11", match: (c) => /^(Close notifications|סגירת ההתראות)$/.test(c.name) },
  { id: "H12", match: (c) => /^(Mark all as read|סימון הכול כנקרא)$/.test(c.name) },
  { id: "H13", match: (c) => c.tag === "a" && /\/me\/notifications\?open=/.test(c.href ?? "") },
  { id: "H14", match: (c) => /^(View all notifications|לכל ההתראות)$/.test(c.name) },
  { id: "H15", match: (c) => /^(Retry|ניסיון חוזר)$/.test(c.name) && c.page !== "/me/notifications" },
  // The Radix menu trigger is the only header button with a radix- id (the bell has none).
  { id: "H16", match: (c) => c.region === "header" && c.tag === "button" && /^radix-/.test(c.id ?? "") },
  { id: "H17", match: (c) => c.role === "menuitem" && /^\/me\/(listings|bids|notifications)$/.test(c.target ?? "") },
  { id: "H18", match: (c) => c.role === "menuitem" && /^(Sign out|יציאה)$/.test(c.name) },
  { id: "H21", match: (c) => /^(Back to all cars|חזרה לכל הרכבים)$/.test(c.name) },
  { id: "ER1", match: (c) => c.region === "other" && /^(Reload|Back)$/.test(c.name) },

  // Home
  { id: "HM1", match: (c) => ASK_THE_AGENT.test(c.name) },
  { id: "HM2", match: (c) => c.href === "#all-auctions" },
  { id: "HM3", match: (c) => onHome(c) && c.region === "main" && isListingLink(c) && !ASK_THE_AGENT.test(c.name) && isMastheadCover(c) },
  { id: "HM4", match: (c) => onHome(c) && c.region === "main" && c.tag === "button" && /^(Show |הצגת )/.test(c.name) && !/more|נוספ|these results|התוצאות/.test(c.name) },
  { id: "HM5", match: (c) => /^(Previous car|Next car|הרכב הקודם|הרכב הבא)$/.test(c.name) },
  { id: "HM7", match: (c) => /\?sort=\w+#all-auctions$/.test(c.href ?? "") },
  { id: "HM8", match: (c) => onHome(c) && c.region === "main" && isListingLink(c) && !ASK_THE_AGENT.test(c.name) && !isMastheadCover(c) },
  { id: "HM9", match: (c) => c.controls === "filter-panel" },
  { id: "HM10", match: (c) => onHome(c) && c.region === "main" && (c.tag === "input" || (c.type === "submit" && c.tag === "button") || /^\/(he|en)#all-auctions$/.test(c.href ?? "")) },
  { id: "HM11", match: (c) => c.controls === "sort-menu" || (onHome(c) && c.region === "main" && c.tag === "a" && /^\?sort=\w+$/.test(c.query) && !/#/.test(c.href)) },
  { id: "HM13", match: (c) => onHome(c) && c.region === "main" && c.target === "/sell" },
  { id: "HM15", match: (c) => /^(Remove filter|הסרת הסינון)/.test(c.name) },
  // SL1 (sell view) has the same name; the collector reaches it only from find results.
  { id: "HM16", match: (c) => /^(Back to all auctions|חזרה לכל המכירות)$/.test(c.name) },
  { id: "HM18", match: (c) => /^(Show \d+ more match|הצגת .*נוספ)/.test(c.name) },

  // Chat bar and conversation
  { id: "CV1", match: (c) => c.id === "chat-bar-input" },
  { id: "CV2", match: (c) => c.region === "chat-bar" && c.type === "submit" && onHome(c) },
  { id: "CV3", match: (c) => c.region === "chat-bar" && c.type === "submit" && onListing(c) },
  { id: "CV4", match: (c) => c.region === "chat-bar" && (/^(Attach a photo of the plate|צירוף תמונה של לוחית|Attach a document|צירוף מסמך)/.test(c.name) || c.type === "file") },
  { id: "CV5", match: (c) => c.region === "chat-bar" && /^(Take a photo|צילום תמונה)$/.test(c.name) },
  { id: "CV6", match: (c) => c.region === "dialog" && onHome(c) && /^(Take photo|צילום|Use photo|שימוש בתמונה|Retake|צילום מחדש|Open device camera|פתיחת מצלמת המכשיר|Attach a file|צירוף קובץ|Cancel|ביטול)$/.test(c.name) },
  { id: "CV7", match: (c) => c.region !== "dialog" && /^(Close|סגירה)$/.test(c.name) },
  { id: "CV8", match: (c) => /^(Open conversation|Close conversation|Show chat|Show conversation|פתיחת השיחה|סגירת השיחה|הצגת הצ׳אט|הצגת השיחה)/.test(c.name) },
  { id: "CV9", match: (c) => /^(Compare last two cars privately|השוואה פרטית)/.test(c.name) },
  { id: "CV10", match: (c) => /^(Hide conversation|הסתרת השיחה)$/.test(c.name) },
  { id: "CV11", match: (c) => /^(New conversation|שיחה חדשה)$/.test(c.name) },
  { id: "CV12", match: (c) => /^(Show these results|הצגת התוצאות האלה)$/.test(c.name) },
  { id: "CV13", match: (c) => /#question-/.test(c.href ?? "") },
  { id: "CV14", match: (c) => c.tag === "button" && /^(Chat|Car|Results|צ׳אט|רכב|תוצאות)$/.test(c.name) },
  { id: "CV15", match: (c) => /^(Manage your listing|ניהול המודעה שלך|Browse live auctions|למכרזים הפעילים)$/.test(c.name) },

  // Listing
  { id: "LS1", match: (c) => c.tag === "button" && /^(Photo \d+ of \d+|תמונה \d+ מתוך \d+)/.test(c.name) },
  { id: "LS2", match: (c) => /^(All photos|כל התמונות)/.test(c.name) },
  { id: "LS3", match: (c) => /^(Previous photo|Next photo|התמונה הקודמת|התמונה הבאה)$/.test(c.name) },
  { id: "LS4", match: (c) => /^(Close the photos|סגירת התמונות)$/.test(c.name) },
  // LS6's scope names "listing badges and seller detail badges": the seller detail page
  // (SellerListing.tsx) renders the same BadgeRow, with the same badge-control- ids.
  { id: "LS6", match: (c) => (onListing(c) || onSellerPage(c)) && /^badge-control-/.test(c.id ?? "") },
  // The documents bar; the per-document rows render only after it opens, which the collector does not do.
  { id: "LS8", match: (c) => c.controls === "document-facts-list" },
  { id: "LS9", match: (c) => /^(Show \d+ more question|עוד (שאלה אחת|\d+ שאלות))/.test(c.name) },
  { id: "LS10", match: (c) => /(more source|Fewer sources|עוד (מקור|\d+ מקורות)|פחות מקורות)/.test(c.name) },
  // LS11's scope is "Q&A and awaiting replies on My listings"; AC6 points back at it.
  { id: "LS11", match: (c) => (onListing(c) || c.page === "/me/listings") && /^(Translate|Translating|Show original|תרגום|מתרגם|הצגת המקור)/.test(c.name) },
  { id: "LS13", match: (c) => onListing(c) && c.region === "chat" && isListingLink(c) },
  { id: "LS16", match: (c) => c.tag === "summary" && /(Registry details for verification|פרטי רישום לאימות)/.test(c.name) },

  // Auction
  { id: "AU1", match: (c) => c.controls === "bid-panel" && !/^(Place bid|הגשת הצעה)$/.test(c.name) },
  { id: "AU2", match: (c) => /^(Sign in to bid|כניסה כדי להציע)$/.test(c.name) },
  { id: "AU3", match: (c) => c.controls === "bid-panel" && /^(Place bid|הגשת הצעה)$/.test(c.name) },
  { id: "AU5", match: (c) => onListing(c) && c.region === "main" && (c.type === "number" || (c.type === "submit" && /^(Bid|הגשת הצעה)$/.test(c.name))) },
  { id: "AU6", match: (c) => c.region === "dialog" && onListing(c) && /^(Edit|עריכה|Confirm|אישור|Submitting…|שולח…)$/.test(c.name) },

  // Sell form (SL1–SL8 belong to the home sell view, which the collector does not open)
  { id: "SL3", match: (c) => onHome(c) && /^(Create draft|יצירת טיוטה|Creating|יוצר)/.test(c.name) },
  { id: "SL9", match: (c) => c.page === "/sell" && ((c.tag === "input" && /^(Plate number|מספר רכב)/.test(c.name)) || (c.type === "submit" && /^(Look up|חיפוש)$/.test(c.name))) },
  { id: "SL10", match: (c) => c.page === "/sell" && (["number", "datetime-local"].includes(c.type) || c.tag === "select") },
  { id: "SL11", match: (c) => c.page === "/sell" && /^(Write my listing|Write again|כתבו לי את המודעה|לכתוב מחדש|Replace my text|Keep my text)/.test(c.name) },
  { id: "SL12", match: (c) => c.page === "/sell" && (c.role === "tab" || ((c.tag === "textarea" || (c.tag === "input" && !c.type)) && /title|description|כותרת|תיאור/i.test(c.name))) },
  { id: "SL13", match: (c) => c.page === "/sell" && /^(Create draft|יצירת טיוטה|Creating|יוצר)/.test(c.name) },

  // Seller page
  { id: "SR1", match: (c) => /^(Add photos|הוספת תמונות)$/.test(c.name) },
  { id: "SR2", match: (c) => onSellerPage(c) && /^(Delete |מחיקה: |מחיקת )/.test(c.name) },
  { id: "SR5", match: (c) => /^(Add documents|הוספת מסמכים)$/.test(c.name) },
  { id: "SR6", match: (c) => /^(Check again|Retry check|בדיקה חוזרת|לנסות לבדוק שוב)(: |$)/.test(c.name) },
  { id: "SR7", match: (c) => /^(Refresh checks|רענון הבדיקות)$/.test(c.name) },
  { id: "SR8", match: (c) => /^(Send for checks|Submit again|שליחה לבדיקה|שליחה מחדש|Sending|שולח)/.test(c.name) },
  { id: "SR9", match: (c) => onSellerPage(c) && (/^(Upload a document|I don’t have it|Reopen|Proceed with this conflict|העלאת מסמך|אין לי את המסמך|פתיחה מחדש|להמשיך עם הסתירה)$/.test(c.name) || c.type === "radio" || c.type === "checkbox") },
  { id: "SR10", match: (c) => onSellerPage(c) && /^(Check original photo date|Save mileage|Upload another photo|Use |בדיקת תאריך|שמירת קילומטראז|העלאת תמונה נוספת|שימוש ב)/.test(c.name) },
  { id: "SR11", match: (c) => /^(Upload: |העלאה: )/.test(c.name) },
  { id: "SR12", match: (c) => /^(See the public page|לדף המודעה כפי שהקונים)/.test(c.name) },
  { id: "SR14", match: (c) => (onListing(c) || c.page === "/me/listings") && (/^(Publish reply|Publish as is|Edit reply|Save reply|Remove|פרסום התשובה|פרסום כפי שהיא|עריכת התשובה|שמירת התשובה|הסרה)$/.test(c.name) || (c.tag === "textarea" && /reply|תשובה/i.test(c.name))) },

  // Account
  { id: "AC1", match: (c) => c.page === "/sign-in" && c.region === "main" && (["email", "password"].includes(c.type) || c.type === "submit") },
  // AC2's scope is "/sign-in and /sign-up": each form links to the other.
  { id: "AC2", match: (c) => c.region === "main" && ((c.page === "/sign-in" && c.target === "/sign-up") || (c.page === "/sign-up" && c.target === "/sign-in")) },
  { id: "AC3", match: (c) => c.page === "/sign-up" && c.region === "main" && (c.tag === "input" || c.type === "submit") },
  { id: "AC5", match: (c) => c.page === "/me/listings" && (c.target === "/sell/{id}" || (c.tag === "button" && /^(Delete|מחיקה)/.test(c.name))) },
  // AwaitingReplies.tsx is the only /listings/{id} link on /me/listings (rows link to /sell/{id}).
  { id: "AC6", match: (c) => c.page === "/me/listings" && isListingLink(c) },
  { id: "AC7", match: (c) => c.page === "/me/listings" && c.region === "main" && c.target === "/sell" },
  { id: "AC8", match: (c) => c.page === "/me/bids" && isListingLink(c) },
  { id: "AC9", match: (c) => c.page === "/me/notifications" && c.region === "main" && c.tag === "button" },
];

/** Rows the collector cannot see as a rendered control, and why. Anything else that never
 * matched is reported as unexplained. */
const NOT_A_CONTROL = "text, behaviour or absence: no rendered control to match";
const NOT_REACHED = "state not reached by the collector's routes and clicks";
const UNOBSERVED_REASON = {
  H12: "needs notifications; the mock has no notifications route",
  H13: "needs notifications; the mock has no notifications route",
  H15: "renders only after a rejected recent-notifications request: supplementary state home/bell-failed (stubbed 503). The baseline mock answers that request with a 200 profile, so the baseline cannot show it",
  H19: NOT_A_CONTROL, H20: NOT_A_CONTROL,
  HM6: NOT_A_CONTROL, HM12: NOT_A_CONTROL, HM14: NOT_A_CONTROL, HM19: NOT_A_CONTROL,
  HM13: "needs a fixture with no live cars",
  HM17: "needs a clarification turn in find; the collector's one query got plain results",
  HM18: "the collector's one find query returned two cars, too few for “more matches”",
  CV6: "only the camera-unavailable fallback is reachable headless; Take photo, Use photo and Retake are not",
  CV7: "needs a notice card (an error or refusal) in the chat bar",
  CV9: "needs two cars opened in one conversation",
  CV12: "needs a search turn in an open conversation",
  CV13: "needs an answered question turn in the conversation",
  CV15: "renders only in an open conversation's transcript: supplementary states home/owner-ask-open and home/closed-car-open-chat. Absent on direct entry with the chat closed, as the inventory states",
  CV16: NOT_A_CONTROL, CV17: NOT_A_CONTROL,
  LS5: NOT_A_CONTROL, LS7: NOT_A_CONTROL, LS12: NOT_A_CONTROL, LS14: NOT_A_CONTROL, LS15: NOT_A_CONTROL,
  LS9: "the fixture listings have too few questions for “more questions”",
  AU4: NOT_A_CONTROL, AU7: NOT_A_CONTROL, AU8: NOT_A_CONTROL, AU9: NOT_A_CONTROL, AU10: NOT_A_CONTROL, AU11: NOT_A_CONTROL,
  SL1: NOT_REACHED, SL2: NOT_REACHED, SL3: NOT_REACHED, SL4: NOT_REACHED, SL5: NOT_REACHED,
  SL6: NOT_REACHED, SL7: NOT_REACHED, SL8: NOT_REACHED,
  SL10: "renders after a plate lookup; the collector does not submit one",
  SL11: "renders after a plate lookup; the collector does not submit one",
  SL12: "renders after a plate lookup; the collector does not submit one",
  SL13: "renders after a plate lookup; the collector does not submit one",
  SL14: NOT_A_CONTROL, SL15: NOT_A_CONTROL,
  SR3: NOT_A_CONTROL, SR4: NOT_A_CONTROL, SR13: NOT_A_CONTROL, SR15: NOT_A_CONTROL,
  SR7: "needs a slow or failed check refresh",
  SR9: "no fixture listing has an open badge action",
  SR10: "no fixture listing is in mileage review",
  AC4: NOT_A_CONTROL, AC10: NOT_A_CONTROL,
  AC9: "the mock has no notifications route, so /me/notifications crashes into ER1",
  AN1: NOT_A_CONTROL, AN2: NOT_A_CONTROL, AN3: NOT_A_CONTROL, AN4: NOT_A_CONTROL,
};

/** Clicked states that cannot happen for a role or width, with the reason. A failed attempt
 * there is expected; anywhere else it is a collector problem. */
const NOT_APPLICABLE = [
  { state: "menu-open", widths: [1366], why: "the menu button is hidden at ≥700 px" },
  { state: "account-open", roles: ["guest"], why: "a guest has no account menu" },
  { state: "bell-open", roles: ["guest"], why: "a guest has no bell" },
  { state: "bid-confirm", roles: ["guest", "seller"], why: "no bid form for a guest or for the owner" },
  { state: "chat-open", roles: ["seller"], why: "the owner's car has no chat bar" },
];
/** States whose click reached a different control for some roles, so the state name misleads. */
const SUBSTITUTED = [
  { state: "bid-open", roles: ["guest", "seller"], why: "no Place bid, so the click opened the bid history (AU1) instead" },
];
const notApplicable = (record) => NOT_APPLICABLE.find((entry) => entry.state === record.state
  && (!entry.roles || entry.roles.includes(record.role)) && (!entry.widths || entry.widths.includes(record.width)));
const substituted = (record) => SUBSTITUTED.find((entry) => entry.state === record.state && entry.roles.includes(record.role));

const ALL_ROLES = ["guest", "buyer", "seller"];
const SIGNED = ["buyer", "seller"];
const NARROW = [320, 390];
const WIDE = [768, 1280, 1366];
const CHROME = [
  { roles: ALL_ROLES, rows: ["H1", "H3", "H8"] },
  { roles: ALL_ROLES, widths: NARROW, rows: ["H4"] },
  { roles: ALL_ROLES, widths: WIDE, rows: ["H5", "H6", "H7"] },
  { roles: ["guest"], rows: ["H9"] },
  { roles: SIGNED, rows: ["H10", "H16"] },
];
const HOME_ROWS = ["H2", "HM1", "HM2", "HM3", "HM4", "HM5", "HM7", "HM8", "HM9", "HM11", "CV1", "CV2", "CV4", "CV5", "CV8"];
const LIVE_CAR = ["LS1", "LS2", "LS6", "LS8", "LS13", "LS16", "AU1"];
const CRASHED = "F13: on the mock, /me/notifications crashes into Next's default error page, which has no site header";
const PAIR = [390, 1366];

/** The href of each visible control the rules credit to `id` in a record. */
function hrefsOf(record, id) {
  return record.controls.flatMap((control, index) => (control.visible && classify(control, index, record).ids.join() === id ? [control.href] : []));
}
/** CV15 in an open conversation on a car page with no chat bar, leading to `destination`. */
function cv15LeadsTo(destination) {
  return (record) => {
    const problems = [];
    if (!record.probe?.conversationVisible) problems.push("conversation not open");
    if (record.probe?.chatBarCount !== 0) problems.push("chat bar present");
    const wrong = hrefsOf(record, "CV15").filter((href) => href !== destination(record));
    if (wrong.length) problems.push(`CV15 leads to ${wrong.join(", ")}, expected ${destination(record)}`);
    return problems;
  };
}
/** The stub answered the recent-notifications requests with exactly these statuses. */
function stubAnswered(statuses) {
  return (record) => (JSON.stringify(record.probe?.stubCalls ?? null) === JSON.stringify(statuses)
    ? [] : [`stub answered ${JSON.stringify(record.probe?.stubCalls ?? null)}, expected ${JSON.stringify(statuses)}`]);
}

/** What each role must see, from the inventory, per route and state. Each assertion is checked
 * on every successful record in its scope (both locales; the listed widths, else all). `known`
 * names an already recorded cause for a failure, so the report does not present it as new. */
const ASSERTIONS = [
  ...[
    "home", "closed", "listing-live", "listing-ending", "listing-sold", "listing-unknown", "sell",
    "seller-draft", "seller-check-failed", "seller-checking", "seller-live", "me-listings", "me-bids",
    "me-notifications", "sign-in", "sign-up", "unknown",
  ].flatMap((route) => CHROME.map((chrome) => ({
    route, state: "initial", ...chrome,
    known: route === "me-notifications" ? CRASHED : undefined,
  }))),
  { route: "home", state: "initial", roles: ALL_ROLES, rows: HOME_ROWS },
  { route: "closed", state: "initial", roles: ALL_ROLES, rows: ["HM8", "HM9"] },
  { route: "listing-live", state: "initial", roles: ["guest"], rows: [...LIVE_CAR, "H2", "AU2", "CV1", "CV3", "CV8"] },
  { route: "listing-live", state: "initial", roles: ["buyer"], rows: [...LIVE_CAR, "H2", "AU3", "LS10", "LS11", "CV1", "CV3", "CV8"] },
  // CV15 belongs to an open conversation's transcript only (see the supplementary states below).
  { route: "listing-live", state: "initial", roles: ["seller"], rows: [...LIVE_CAR, "LS10", "SR14"], absent: ["CV15"] },
  { route: "listing-ending", state: "initial", roles: ALL_ROLES, rows: ["LS6", "LS8", "LS13", "AU1"] },
  { route: "listing-sold", state: "initial", roles: ALL_ROLES, rows: ["LS1", "LS6", "LS13", "AU1"] },
  { route: "listing-sold", state: "initial", roles: SIGNED, rows: [], absent: ["CV15"] },
  { route: "listing-unknown", state: "initial", roles: ALL_ROLES, rows: ["H21"] },
  { route: "unknown", state: "initial", roles: ALL_ROLES, rows: ["H21"] },
  { route: "sell", state: "initial", roles: SIGNED, rows: ["SL9"] },
  ...["sell", "seller-draft", "seller-live", "me-listings", "me-bids", "me-notifications"].map((route) => (
    { route, state: "initial", roles: ["guest"], rows: ["AC1", "AC2"] })),
  { route: "seller-draft", state: "initial", roles: ["seller"], rows: ["SR1", "SR2", "SR5", "SR8"] },
  { route: "seller-check-failed", state: "initial", roles: ["seller"], rows: ["SR1", "SR2", "SR5", "SR8"] },
  { route: "seller-live", state: "initial", roles: ["seller"], rows: ["SR2", "SR5", "SR6", "SR11", "SR12"] },
  { route: "me-listings", state: "initial", roles: ["seller"], rows: ["AC5", "AC6", "SR14"] },
  { route: "me-listings", state: "initial", roles: ["buyer"], rows: ["AC7"] },
  { route: "me-bids", state: "initial", roles: ["buyer"], rows: ["AC8"] },
  { route: "me-notifications", state: "initial", roles: SIGNED, rows: ["AC9"], known: CRASHED },
  { route: "sign-in", state: "initial", roles: ["guest"], rows: ["AC1", "AC2"] },
  { route: "sign-up", state: "initial", roles: ["guest"], rows: ["AC3"] },
  { route: "home", state: "menu-open", roles: ALL_ROLES, widths: [390], rows: ["H5", "H6", "H7"] },
  { route: "home", state: "filter-open", roles: ALL_ROLES, rows: ["HM10"] },
  { route: "home", state: "sort-open", roles: ALL_ROLES, rows: ["HM11"] },
  { route: "home", state: "account-open", roles: SIGNED, rows: ["H17", "H18"] },
  { route: "home", state: "bell-open", roles: SIGNED, rows: ["H11", "H14"] },
  { route: "home", state: "find-results", roles: ALL_ROLES, rows: ["HM15", "HM16", "HM8", "CV8"] },
  { route: "home", state: "camera-open", roles: ALL_ROLES, rows: ["CV6"] },
  { route: "listing-live", state: "bid-open", roles: ["buyer"], rows: ["AU5"] },
  { route: "listing-live", state: "bid-confirm", roles: ["buyer"], rows: ["AU6"] },
  { route: "listing-live", state: "badges-open", roles: ALL_ROLES, rows: ["LS6"] },
  { route: "listing-live", state: "photos-open", roles: ALL_ROLES, rows: ["LS3", "LS4"] },
  { route: "listing-live", state: "chat-open", roles: ["guest", "buyer"], rows: ["CV10", "CV11", "CV8"] },
  { route: "listing-live", state: "chat-open", roles: ["guest", "buyer"], widths: [390], rows: ["CV14"] },

  // Supplementary states (collect-controls.mjs --supplement). The C4 flows of car-chat.spec.ts.
  { route: "home", state: "owner-ask-open", roles: ["seller"], widths: PAIR, rows: ["CV15"],
    check: cv15LeadsTo((record) => `/${record.locale}/sell/${record.probe?.askTarget}`) },
  { route: "home", state: "closed-car-open-chat", roles: ["guest", "buyer"], widths: PAIR, rows: ["CV15"],
    check: cv15LeadsTo((record) => `/${record.locale}`) },
  // Stubbed: the bell's recent list fails once, then Retry loads an empty page.
  { route: "home", state: "bell-failed", roles: SIGNED, widths: PAIR, rows: ["H15"], check: stubAnswered([503]) },
  { route: "home", state: "bell-retried", roles: SIGNED, widths: PAIR, rows: [], absent: ["H15"],
    check: (record) => [...stubAnswered([503, 200])(record), ...(record.probe?.emptyShown ? [] : ["empty list not shown after Retry"])] },
];
const SUPPLEMENTARY_STATES = new Set(["owner-ask-open", "closed-car-open-chat", "bell-failed", "bell-retried"]);
const isSupplementaryAssertion = (assertion) => SUPPLEMENTARY_STATES.has(assertion.state);

// ---- Validate row IDs against the inventory --------------------------------------------------

const invalid = [];
for (const rule of RULES) if (!inventory.has(rule.id)) invalid.push(`rule ${rule.id}`);
for (const assertion of ASSERTIONS) for (const id of [...assertion.rows, ...(assertion.absent ?? [])]) if (!inventory.has(id)) invalid.push(`assertion ${id} on ${assertion.route}/${assertion.state}`);
for (const id of Object.keys(UNOBSERVED_REASON)) if (!inventory.has(id)) invalid.push(`unobserved reason ${id}`);

// ---- Classify --------------------------------------------------------------------------------

/** Every distinct row whose rule accepts the control, plus any uncertainty notes. */
function classify(control, index, record) {
  const subject = subjectOf(control, index, record);
  const hits = RULES.filter((rule) => rule.match(subject));
  return { ids: [...new Set(hits.map((rule) => rule.id))].sort(), notes: hits.map((rule) => rule.uncertain).filter(Boolean) };
}

const failedAttempt = (record) => record.state !== "initial" && record.actError;
const observedRecords = records.filter((record) => !failedAttempt(record));

const signature = (control, record) => `${record.route}/${record.state} · ${control.region} · ${control.tag}${control.type ? `[${control.type}]` : ""} · “${control.name.replace(/\d[\d,]*/g, "N")}”${control.href ? ` ${control.href.replace(UUID, "{id}").replace(/^\/(he|en)/, "/{locale}")}` : ""}`;

const rowUse = new Map(); // id → { count, baselineCount, places:Set, roles:Set }
const ambiguous = new Map(); // signature → { ids, count }
const unmatched = new Map(); // signature → { count, example }
const uncertain = new Map(); // note → { id, count }
const presentIds = new Map(); // record → Set of ids
const totals = { baseline: { visible: 0, matched: 0 }, supplement: { visible: 0, matched: 0 } };

for (const record of observedRecords) {
  const ids = new Set();
  const total = totals[record.set];
  record.controls.forEach((control, index) => {
    if (!control.visible) return;
    total.visible += 1;
    const result = classify(control, index, record);
    if (result.ids.length === 1) {
      const id = result.ids[0];
      total.matched += 1;
      ids.add(id);
      const use = rowUse.get(id) ?? { count: 0, baselineCount: 0, places: new Set(), roles: new Set() };
      use.count += 1;
      if (isBaseline(record)) use.baselineCount += 1;
      use.places.add(`${record.route}/${record.state}`);
      use.roles.add(record.role);
      rowUse.set(id, use);
      for (const note of result.notes) {
        const entry = uncertain.get(note) ?? { id, count: 0 };
        entry.count += 1;
        uncertain.set(note, entry);
      }
      return;
    }
    const key = `${isBaseline(record) ? "" : "[supplement] "}${signature(control, record)}`;
    const bucket = result.ids.length > 1 ? ambiguous : unmatched;
    const entry = bucket.get(key) ?? { ids: result.ids, count: 0, example: `${record.role} ${record.locale} ${record.width}` };
    entry.count += 1;
    bucket.set(key, entry);
  });
  presentIds.set(record, ids);
}

// ---- Report ----------------------------------------------------------------------------------

const out = [];
const sortedEntries = (map) => [...map].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]));
const sum = (map) => [...map.values()].reduce((total, entry) => total + entry.count, 0);

const initialRecords = baselineRecords.filter((record) => record.state === "initial");
const clicked = baselineRecords.filter((record) => record.state !== "initial");
const failed = clicked.filter((record) => record.actError);
const failedExpected = failed.filter(notApplicable);
const failedUnexpected = failed.filter((record) => !notApplicable(record));
const substitutedRecords = clicked.filter((record) => !record.actError && substituted(record));
const failedControls = failed.reduce((total, record) => total + record.controls.filter((control) => control.visible).length, 0);

const supplementFailed = supplementRecords.filter((record) => record.actError);
const supplementObserved = supplementRecords.length - supplementFailed.length;

out.push("## Scope");
out.push("");
out.push(`Inputs: ${inputs.map((input) => `${input.set} \`${input.file}\` (SHA-256 \`${input.sha256}\`)`).join("; ")}. Raw records stay outside Git.`);
out.push("");
out.push("Baseline (the archived run; these denominators exclude the supplement):");
out.push("");
out.push(`- Page states recorded: ${baselineRecords.length} = ${initialRecords.length} initial loads + ${clicked.length} click attempts.`);
out.push(`- Click attempts: ${clicked.length - failed.length} reached a state, ${failed.length} failed (${failedExpected.length} where the action does not exist for that role or width, ${failedUnexpected.length} unexpected). ${substitutedRecords.length} of the successful clicks reached a different control than the state name says (see [Clicked states](#clicked-states)).`);
out.push(`- Observed states used below: ${initialRecords.length + clicked.length - failed.length} (${initialRecords.length} initial + ${clicked.length - failed.length} clicked). The ${failed.length} failed attempts are excluded: their ${failedControls} visible controls are the unchanged initial page and are already counted there.`);
out.push(`- Visible controls in observed states: ${totals.baseline.visible}. Matched to exactly one row: ${totals.baseline.matched}.`);
out.push("");
out.push("Supplement (states a plain load cannot reach, from `collect-controls.mjs --supplement`):");
out.push("");
out.push(supplementRecords.length === 0
  ? "- None supplied. The supplementary assertions below are not observed, and count as failures."
  : `- Records: ${supplementRecords.length} from ${supplementPaths.length} file(s): ${supplementObserved} reached their state, ${supplementFailed.length} failed. Visible controls in reached states: ${totals.supplement.visible}, matched to exactly one row: ${totals.supplement.matched}.`);
out.push("");
out.push("Both sets:");
out.push("");
out.push(`- Ambiguous: ${sum(ambiguous)}. Unmatched: ${sum(unmatched)}. Matched through an uncertain mapping: ${sum(uncertain)}.`);
out.push(`- Inventory rows: ${inventory.size}. Rules: ${RULES.length} for ${new Set(RULES.map((rule) => rule.id)).size} rows. Presence assertions: ${ASSERTIONS.length} = ${ASSERTIONS.filter((assertion) => !isSupplementaryAssertion(assertion)).length} on baseline states + ${ASSERTIONS.filter(isSupplementaryAssertion).length} on supplementary states.`);
out.push("");

out.push("## Row IDs not in the inventory");
out.push(invalid.length === 0 ? "None: every rule, assertion and reason names a row in demo-l-controls.md." : invalid.map((line) => `- ${line}`).join("\n"));
out.push("");

out.push("## Ambiguous controls (accepted by more than one row's rule; credited to none)");
out.push(ambiguous.size === 0 ? "None." : sortedEntries(ambiguous).map(([key, entry]) => `- ${entry.count}× ${key} → ${entry.ids.join(" / ")} (e.g. ${entry.example})`).join("\n"));
out.push("");
out.push("## Unmatched visible controls");
out.push(unmatched.size === 0 ? "None." : sortedEntries(unmatched).map(([key, entry]) => `- ${entry.count}× ${key} (e.g. ${entry.example})`).join("\n"));
out.push("");
out.push("## Uncertain mappings (matched, but the inventory does not name this control)");
const legacyCover = observedRecords.some((record) => isBaseline(record) && record.controls.some((control) => control.visible && !control.dataAttributes));
if (uncertain.size) out.push(sortedEntries(uncertain).map(([note, entry]) => `- ${entry.id}, ${entry.count}×: ${note}`).join("\n"));
if (!uncertain.size && !legacyCover) out.push("None.");
if (legacyCover) out.push("- HM3 vs HM8: these records predate the collector's `dataAttributes` field, so the masthead cover is told from a card by DOM order (the listing link right after the masthead's `#all-auctions` anchor). The per-state HM3 tally under the presence assertions checks that this finds exactly one cover on every home page that shows the masthead.");
out.push("");

out.push("## Presence assertions");
out.push("Each row must render on every observed record in scope (both locales; listed widths, else 320–1366). Rows a role cannot have are not asserted. “Absent” rows must not render there. A state with no observed record is “not observed”, never a pass. Supplementary rows also check where the control leads or what the stub answered.");
out.push("");
out.push("| Route / state | Roles | Widths | Rows | Records | Result |");
out.push("|---|---|---|---|---|---|");
const tally = { baseline: { pass: 0, fail: 0, known: 0, unobserved: 0 }, supplement: { pass: 0, fail: 0, known: 0, unobserved: 0 } };
/** "buyer he 320, 390 · seller en all widths": records grouped by role and locale. */
function describeRecords(list) {
  const groups = new Map();
  for (const record of list) {
    const key = `${record.role} ${record.locale}`;
    groups.set(key, [...(groups.get(key) ?? []), record.width]);
  }
  return [...groups].map(([key, widths]) => `${key} ${widths.length === 5 ? "all widths" : widths.sort((a, b) => a - b).join(", ")}`).join(" · ");
}
for (const assertion of ASSERTIONS) {
  const scope = records.filter((record) => record.route === assertion.route && record.state === assertion.state
    && assertion.roles.includes(record.role) && (!assertion.widths || assertion.widths.includes(record.width)));
  const usable = scope.filter((record) => !failedAttempt(record));
  const misses = [];
  for (const id of assertion.rows) {
    const absent = usable.filter((record) => !presentIds.get(record).has(id));
    if (absent.length) misses.push(`**${id} missing** on ${absent.length === usable.length ? "all" : describeRecords(absent)}`);
  }
  for (const id of assertion.absent ?? []) {
    const present = usable.filter((record) => presentIds.get(record).has(id));
    if (present.length) misses.push(`**${id} present** on ${present.length === usable.length ? "all" : describeRecords(present)}`);
  }
  for (const record of assertion.check ? usable : []) {
    const problems = assertion.check(record);
    if (problems.length) misses.push(`**${record.role} ${record.locale} ${record.width}**: ${problems.join(", ")}`);
  }
  const counts = tally[isSupplementaryAssertion(assertion) ? "supplement" : "baseline"];
  let result = misses.length ? misses.join("; ") : "pass";
  if (misses.length && assertion.known) result += `. Known cause: ${assertion.known}`;
  if (usable.length === 0) result = "**not observed**: no observed record in scope";
  if (usable.length < scope.length) result += ` (${scope.length - usable.length} failed attempts excluded)`;
  if (usable.length === 0) counts.unobserved += 1;
  else if (misses.length) counts[assertion.known ? "known" : "fail"] += 1;
  else counts.pass += 1;
  const rows = [...assertion.rows, ...(assertion.absent ?? []).map((id) => `absent ${id}`)].join(" ");
  out.push(`| ${assertion.route}/${assertion.state} | ${assertion.roles.map((role) => ROLE_LETTER[role]).join(" ")} | ${assertion.widths?.join(", ") ?? "all"} | ${rows} | ${usable.length} | ${result} |`);
}
out.push("");
for (const [set, counts] of Object.entries(tally)) {
  const total = counts.pass + counts.fail + counts.known + counts.unobserved;
  out.push(`- ${set === "baseline" ? "Baseline states" : "Supplementary states"}: ${counts.pass} of ${total} pass. ${counts.known} fail with a known, recorded cause, ${counts.fail} fail without one, ${counts.unobserved} not observed.`);
}
out.push("");

const coversByState = new Map();
for (const record of observedRecords.filter((item) => item.route === "home" && isBaseline(item))) {
  const covers = [...record.controls.entries()].filter(([index, control]) => control.visible && classify(control, index, record).ids.join() === "HM3").length;
  const tally = coversByState.get(record.state) ?? new Map();
  tally.set(covers, (tally.get(covers) ?? 0) + 1);
  coversByState.set(record.state, tally);
}
out.push("HM3 cover links per observed baseline home page (the masthead shows one cover; find results replace the masthead):");
for (const [state, tally] of [...coversByState].sort((a, b) => a[0].localeCompare(b[0]))) {
  out.push(`- ${state}: ${[...tally].sort((a, b) => a[0] - b[0]).map(([covers, pages]) => `${covers} cover${covers === 1 ? "" : "s"} on ${pages} pages`).join(", ")}`);
}
out.push("");

out.push("## Row coverage");
out.push("Observed means at least one visible control matched the row in an observed state. “Supplement only” means no baseline record showed it. Roles are checked against the row's Roles column (G B S; L counts as B).");
out.push("");
out.push("| Row | Status | Visible occurrences (baseline + supplement) | Routes / states | Roles seen | Note |");
out.push("|---|---|---|---|---|---|");
const counts = { observed: 0, supplementOnly: 0, explained: 0, unexplained: 0, roleMismatch: 0 };
for (const [id, row] of inventory) {
  const use = rowUse.get(id);
  if (!use) {
    const reason = UNOBSERVED_REASON[id];
    counts[reason ? "explained" : "unexplained"] += 1;
    out.push(`| ${id} | unobserved | 0 | — | — | ${reason ?? "**unexplained: no rule or no matching control**"} |`);
    continue;
  }
  counts.observed += 1;
  const supplementOnly = use.baselineCount === 0;
  if (supplementOnly) counts.supplementOnly += 1;
  const allowed = (row.roles ?? "").replace("L", "B");
  const extra = row.roles ? [...use.roles].filter((role) => !allowed.includes(ROLE_LETTER[role])) : [];
  if (extra.length) counts.roleMismatch += 1;
  const notes = [];
  if (extra.length) notes.push(`**seen for ${extra.join(", ")}; inventory lists ${row.roles}**`);
  if (UNOBSERVED_REASON[id]) notes.push(supplementOnly ? UNOBSERVED_REASON[id] : `partly: ${UNOBSERVED_REASON[id]}`);
  const roles = ALL_ROLES.filter((role) => use.roles.has(role)).map((role) => ROLE_LETTER[role]).join(" ");
  const occurrences = use.count === use.baselineCount ? `${use.count}` : `${use.baselineCount} + ${use.count - use.baselineCount}`;
  out.push(`| ${id} | ${supplementOnly ? "observed, supplement only" : "observed"} | ${occurrences} | ${[...use.places].sort().join(", ")} | ${roles} | ${notes.join("; ")} |`);
}
out.push("");
out.push(`Observed ${counts.observed} (${counts.observed - counts.supplementOnly} in the baseline, ${counts.supplementOnly} only in the supplement), unobserved with a stated reason ${counts.explained}, unobserved without one ${counts.unexplained}. Rows seen for a role the inventory does not list: ${counts.roleMismatch}.`);
out.push("");

out.push("## Visible controls per route and role (initial state, HE / EN at 390 and 1366 px)");
out.push("| Route | Role | HE 390 | EN 390 | HE 1366 | EN 1366 | HTTP | Final path |");
out.push("|---|---|---|---|---|---|---|---|");
const countOf = (route, role, locale, width) => {
  const record = initialRecords.find((item) => item.route === route && item.role === role && item.locale === locale && item.width === width);
  return record ? record.controls.filter((control) => control.visible).length : "–";
};
for (const route of [...new Set(initialRecords.map((record) => record.route))]) {
  for (const role of ALL_ROLES) {
    const sample = initialRecords.find((item) => item.route === route && item.role === role && item.locale === "en" && item.width === 1366);
    out.push(`| ${route} | ${role} | ${countOf(route, role, "he", 390)} | ${countOf(route, role, "en", 390)} | ${countOf(route, role, "he", 1366)} | ${countOf(route, role, "en", 1366)} | ${sample?.status ?? "–"} | ${(sample?.finalPath ?? "–").replace(UUID, "{id}")} |`);
  }
}
out.push("");

out.push("## Clicked states");
out.push("| Route / state | Role | Locale | Width | Result |");
out.push("|---|---|---|---|---|");
for (const record of clicked) {
  let result = `${record.controls.filter((control) => control.visible).length} visible controls`;
  if (record.actError) {
    const expected = notApplicable(record);
    result = expected ? `failed as expected: ${expected.why}` : `**failed unexpectedly**: ${record.actError.replace(/\|/g, "/").slice(0, 90)}`;
  } else if (substituted(record)) {
    result += `; ${substituted(record).why}`;
  }
  out.push(`| ${record.route} / ${record.state} | ${record.role} | ${record.locale} | ${record.width} | ${result} |`);
}
out.push("");

out.push("## Supplementary states");
out.push("Every record from the supplement files, with what the collector observed. The bell states run behind a labelled stub of the bell's recent list only; the unread count and /me/notifications still reach the shared mock, so F13 is not masked.");
out.push("");
out.push("| Route / state | Role | Locale | Width | Final path | Result |");
out.push("|---|---|---|---|---|---|");
for (const record of supplementRecords) {
  const probe = record.probe ?? {};
  const facts = [
    probe.stub && `stub answered ${JSON.stringify(probe.stubCalls)}`,
    probe.conversationVisible !== undefined && `conversation ${probe.conversationVisible ? "open" : "closed"}, chat bar ${probe.chatBarCount}`,
    probe.chatPaneOpenedBySwitch && "transcript brought forward with the Chat switch (CV14)",
    probe.emptyShown && "empty list shown after Retry",
  ].filter(Boolean);
  const result = record.actError ? `**failed**: ${record.actError.replace(/\|/g, "/").slice(0, 90)}` : `${record.controls.filter((control) => control.visible).length} visible controls; ${facts.join("; ")}`;
  out.push(`| ${record.route} / ${record.state} | ${record.role} | ${record.locale} | ${record.width} | ${(record.finalPath ?? "–").replace(UUID, "{id}")} | ${result} |`);
}
if (supplementRecords.length === 0) out.push("| — | — | — | — | — | none supplied |");
const stubs = [...new Set(supplementRecords.map((record) => record.probe?.stub).filter(Boolean))];
if (stubs.length) out.push(`\nStub: ${stubs.join("; ")}.`);
out.push("");

out.push("## Sideways overflow (scrollWidth − clientWidth > 0)");
const overflow = records.filter((record) => record.sidewaysOverflowPx > 0);
out.push(overflow.length === 0 ? "None." : overflow.map((record) => `- ${isBaseline(record) ? "" : "[supplement] "}${record.route}/${record.state} · ${record.role} ${record.locale} ${record.width}: ${record.sidewaysOverflowPx}px`).join("\n"));
out.push("");

out.push("## Console errors");
const errors = new Map();
for (const record of records) {
  for (const text of record.consoleErrors) {
    const key = `${isBaseline(record) ? "" : "[supplement] "}${record.route}/${record.state} · ${text.replace(UUID, "{id}").slice(0, 140)}`;
    errors.set(key, { count: (errors.get(key)?.count ?? 0) + 1 });
  }
}
out.push(errors.size === 0 ? "None." : sortedEntries(errors).map(([key, entry]) => `- ${entry.count}× ${key}`).join("\n"));
out.push("");

out.push("## Visible targets under 44×44 CSS px at 390 px, by checklist row");
out.push("Smallest box per row across both locales, observed baseline states only (supplementary states follow below the table). Under 40 px is marked; 40–43 px is a near miss. A card title link that stretches over its card (HM8, LS13) is measured as the text box, so it is listed but its real target is the card. `?` is an unmatched or ambiguous control.");
out.push("");
out.push("| Row | Smallest | Example name | Occurrences |");
out.push("|---|---|---|---|");
function smallTargets(list) {
const small = new Map();
for (const record of list.filter((item) => item.width === 390)) {
  record.controls.forEach((control, index) => {
    if (!control.visible || (control.width >= 44 && control.height >= 44)) return;
    const ids = classify(control, index, record).ids;
    const id = ids.length === 1 ? ids[0] : "?";
    const entry = small.get(id) ?? { width: 999, height: 999, name: "", count: 0 };
    if (Math.min(control.width, control.height) < Math.min(entry.width, entry.height)) Object.assign(entry, { width: control.width, height: control.height, name: control.name.slice(0, 50) });
    entry.count += 1;
    small.set(id, entry);
  });
}
return small;
}
const small = smallTargets(observedRecords.filter(isBaseline));
const sideOf = (entry) => Math.min(entry.width, entry.height);
for (const [id, entry] of [...small].sort((a, b) => sideOf(a[1]) - sideOf(b[1]) || a[0].localeCompare(b[0]))) {
  const mark = sideOf(entry) < 40 ? " **under 40**" : "";
  out.push(`| ${id} | ${entry.width}×${entry.height}${mark} | ${entry.name} | ${entry.count} |`);
}
const supplementSmall = [...smallTargets(observedRecords.filter((record) => !isBaseline(record)))]
  .filter(([id]) => !small.has(id))
  .sort((a, b) => sideOf(a[1]) - sideOf(b[1]) || a[0].localeCompare(b[0]));
out.push("");
out.push(`Rows under 44×44 at 390 px only in supplementary states: ${supplementSmall.length === 0 ? "none." : supplementSmall.map(([id, entry]) => `${id} ${entry.width}×${entry.height}${sideOf(entry) < 40 ? " (under 40)" : ""} “${entry.name}”, ${entry.count}×`).join(" · ")}`);

process.stdout.write(out.join("\n") + "\n");
if (invalid.length) process.exitCode = 1;
