import type { Locale } from "@/i18n/routing";

/** 065J: the conversation's bid sentences that the `auction` catalogue does not already hold.
 * They move to `messages/ui/<locale>.json` as `chat_bid` when 065J is wired into the shell. */
export const CHAT_BID_TEXT: Record<Locale, Record<string, string>> = {
  he: {
    reading: "בודקים את המכירה על הרכב.",
    ask_amount: "כמה תרצה להציע?",
    facts_high_bid: "ההצעה הגבוהה <ltr>{price}</ltr> · מינימום <ltr>{minimum}</ltr>",
    facts_starting_price: "מחיר פתיחה <ltr>{price}</ltr> · מינימום <ltr>{minimum}</ltr>",
    unclear: "לא הבנתי את הסכום. כתבו סכום בשקלים שלמים, למשל 88,000.",
    minimum_rose: "ההצעה המינימלית עלתה ל-<ltr>{minimum}</ltr>. ההצעה של <ltr>{amount}</ltr> לא נשלחה.",
    confirm_heading: "לשלוח הצעה על הרכב הזה?",
    price_moved: "התקבלה הצעה חדשה. הסכום שלך עדיין מעל המינימום, <ltr>{minimum}</ltr>.",
    nothing_sent: "שום דבר לא נשלח עד שתאשרו.",
    cancel: "ביטול",
    cancelled: "ההצעה בוטלה. שום דבר לא נשלח.",
    dropped: "ההצעה לא נשלחה: הרכב, החיפוש או החשבון השתנו.",
    sign_in: "כדי להציע צריך להיכנס. אחרי הכניסה נבדוק שוב את המכירה ותאשרו את הסכום מחדש.",
    closed: "המכירה על הרכב הזה סגורה. שום דבר לא נשלח.",
    retry: "ניסיון חוזר",
  },
  en: {
    reading: "Checking this car's auction.",
    ask_amount: "How much would you like to bid?",
    facts_high_bid: "High bid <ltr>{price}</ltr> · Minimum <ltr>{minimum}</ltr>",
    facts_starting_price: "Starting price <ltr>{price}</ltr> · Minimum <ltr>{minimum}</ltr>",
    unclear: "I couldn't read that amount. Write a whole number of shekels, for example 88,000.",
    minimum_rose: "The minimum bid rose to <ltr>{minimum}</ltr>. Your bid of <ltr>{amount}</ltr> was not sent.",
    confirm_heading: "Send this bid?",
    price_moved: "A new bid came in. Your amount is still above the minimum, <ltr>{minimum}</ltr>.",
    nothing_sent: "Nothing is sent until you confirm.",
    cancel: "Cancel",
    cancelled: "Bid cancelled. Nothing was sent.",
    dropped: "The bid was not sent: the car, the search or the account changed.",
    sign_in: "Sign in to bid. After you sign in, the auction is checked again and you confirm the amount again.",
    closed: "This car's auction is closed. Nothing was sent.",
    retry: "Try again",
  },
};
