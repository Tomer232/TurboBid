import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import {
  BUYER_ACCOUNT,
  expectOnlyItsOwnLanguage,
  LOCALES,
  openBadgeRows,
  openSignedIn,
  resetApi,
  SELLER_ACCOUNT,
  signIn,
} from "./helpers";

const LIVE_LISTING = `/listings/${LISTING_IDS.live}`;

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

function questionItem(page: Page, text: string) {
  return page.locator("li[data-question-status]").filter({ hasText: text });
}

async function ask(page: Page, text: string) {
  await page.getByLabel("Ask about this car").fill(text);
  await page.getByRole("button", { name: "Ask" }).click();
}

test("AC-36: a buyer asks, the seller replies from my listings, the buyer sees the reply", async ({ page }) => {
  await signIn(page, BUYER_ACCOUNT, "en", LIVE_LISTING);
  await expect(page).toHaveURL(`/en${LIVE_LISTING}`);

  await ask(page, "Were there any claims on this car?");
  const answered = page.locator("li[data-question-status]").first();
  await expect(answered).toContainText("Were there any claims on this car?");
  await expect(answered).toHaveAttribute("data-question-status", "answered");
  await expect(answered).toContainText("נזק חלקי לפגוש אחורי");
  await expect(answered).toContainText("Insurance claims report, page 2");
  await expect(page.getByLabel("Ask about this car")).toHaveValue("");

  await ask(page, "Is there a lien on the car?");
  const notProvided = questionItem(page, "Is there a lien on the car?");
  await expect(notProvided).toHaveAttribute("data-question-status", "not_provided");
  // 059D BA-2, BA-3: the buyer sees the plain line, never the document that would answer.
  await expect(notProvided).toContainText("This listing doesn't say. Sent to the seller.");
  await expect(notProvided).not.toContainText("would answer");

  await page.context().clearCookies();
  await signIn(page, SELLER_ACCOUNT, "en", "/me/listings");
  await expect(page).toHaveURL("/he/me/listings");
  const waiting = page.getByRole("region", { name: "שאלות שמחכות לתשובה שלך" });
  await expect(waiting.locator("li[data-question-status]")).toHaveCount(2);
  const buyerQuestion = questionItem(page, "Is there a lien on the car?");
  // 059D BA-4: the seller alone keeps the document that would answer, in the seller's language.
  await expect(buyerQuestion.getByTestId("seller-suggestion")).toHaveText("מוצג רק לך. מסמך שיענה על השאלה: דוח תביעות ביטוח.");
  await buyerQuestion.getByLabel("התשובה שלך").fill("אין שעבוד על הרכב.");
  await buyerQuestion.getByRole("button", { name: "פרסום התשובה" }).click();
  await expect(buyerQuestion.getByTestId("seller-reply")).toContainText("אין שעבוד על הרכב.");

  await page.context().clearCookies();
  await signIn(page, BUYER_ACCOUNT, "en", LIVE_LISTING);
  const replied = questionItem(page, "Is there a lien on the car?");
  await expect(replied).toHaveAttribute("data-question-status", "answered_by_seller");
  await expect(replied.getByTestId("seller-reply")).toContainText("Seller's statement, not verified");
  await expect(replied.getByTestId("seller-reply")).toContainText("אין שעבוד על הרכב.");
});

test("059D BA-4: on the car page the seller alone gets the suggestion, from the private route", async ({ page }) => {
  await signIn(page, BUYER_ACCOUNT, "en", LIVE_LISTING);
  await ask(page, "Is there a lien on the car?");
  const asked = questionItem(page, "Is there a lien on the car?");
  await expect(asked).toHaveAttribute("data-question-status", "not_provided");
  await expect(asked.getByTestId("seller-suggestion")).toHaveCount(0);

  // A visitor reads the redacted public list and never the seller's route.
  await page.context().clearCookies();
  const privateReads: string[] = [];
  page.on("request", (sent) => {
    if (sent.url().endsWith("/users/me/questions/awaiting-reply")) privateReads.push(sent.url());
  });
  await page.goto(`/en${LIVE_LISTING}`);
  const listed = (await (await page.request.get(`/api/listing${LIVE_LISTING}/questions`)).json()) as {
    items: { text: string; suggested_document_type: string | null }[];
  };
  expect(listed.items.find((item) => item.text === "Is there a lien on the car?")?.suggested_document_type).toBeNull();
  await expect(questionItem(page, "Is there a lien on the car?").getByTestId("seller-suggestion")).toHaveCount(0);
  expect(privateReads).toHaveLength(0);

  await signIn(page, SELLER_ACCOUNT, "en", LIVE_LISTING);
  const waiting = questionItem(page, "Is there a lien on the car?");
  await expect(waiting.getByTestId("seller-suggestion")).toHaveText("מוצג רק לך. מסמך שיענה על השאלה: דוח תביעות ביטוח.");
  await expect(waiting.getByLabel("התשובה שלך")).toBeVisible();
  // Only questions still waiting for the seller carry one; an answered question never does.
  await expect(page.locator('li[data-question-status="answered"] [data-testid="seller-suggestion"]')).toHaveCount(0);
});

/** Spec 030 AC-6: the fuel question in each language, and the registry line the answer shows. */
const FUEL_QUESTIONS = {
  en: {
    question: "What type of fuel does this car use?",
    askLabel: "Ask about this car",
    askButton: "Ask",
    sentence: "The car runs on petrol.",
    readable: "Fuel: Petrol",
    registry: "Ministry of Transport registry, data as of",
  },
  he: {
    question: "איזה דלק הרכב צורך?",
    askLabel: "שאלה על הרכב",
    askButton: "שליחה",
    sentence: "הרכב מונע בבנזין.",
    readable: "דלק: בנזין",
    registry: "מאגר משרד התחבורה, נתונים מתאריך",
  },
};

for (const locale of LOCALES) {
  test(`spec 030 AC-6, spec 033 AC-12: an answer from the registry's fuel fact names the fuel and the registry in ${locale}`, async ({
    page,
  }) => {
    const fuel = FUEL_QUESTIONS[locale];
    await openSignedIn(page, BUYER_ACCOUNT, locale, LIVE_LISTING);
    await page.getByLabel(fuel.askLabel).fill(fuel.question);
    await page.getByRole("button", { name: fuel.askButton, exact: true }).click();

    const answered = questionItem(page, fuel.question);
    await expect(answered).toHaveAttribute("data-question-status", "answered");
    await expect(answered).toContainText(fuel.sentence);
    const citation = answered.locator('li[data-kind="fact"]');
    await expect(citation).toHaveCount(1);
    await expect(citation).toContainText(fuel.readable);
    await expect(citation).not.toContainText("fuel: petrol");
    await expect(citation).toContainText(fuel.registry);
  });
}

for (const locale of LOCALES) {
  test(`spec 036 AC-8: the hybrid drive row and registry citation are localized in ${locale}`, async ({
    page,
    request,
  }) => {
    const english = locale === "en";
    const drive = english ? "Drive" : "הנעה";
    const hybrid = english ? "Hybrid" : "היברידי";
    const specs = page.getByRole("region", { name: english ? "The car" : "הרכב", exact: true });
    const driveRow = specs.locator("dt").getByText(drive, { exact: true });
    await page.goto(`/${locale}${LIVE_LISTING}`);
    await expect(specs).toBeVisible();
    await expect(driveRow).toHaveCount(0);

    await resetApi(request, { hybridListing: true });
    await openSignedIn(page, BUYER_ACCOUNT, locale, LIVE_LISTING);
    await expect(driveRow.locator("..").locator("dd")).toHaveText(hybrid);
    const fuelRow = specs.locator("dt").getByText(english ? "Fuel" : "דלק", { exact: true });
    await expect(fuelRow.locator("..").locator("dd")).toHaveText(english ? "Petrol" : "בנזין");

    const question = english ? "Is this car a hybrid?" : "האם הרכב היברידי?";
    await page.getByLabel(FUEL_QUESTIONS[locale].askLabel).fill(question);
    await page.getByRole("button", { name: FUEL_QUESTIONS[locale].askButton, exact: true }).click();

    const answered = questionItem(page, question);
    await expect(answered).toHaveAttribute("data-question-status", "answered");
    const citation = answered.locator('li[data-kind="fact"]');
    await expect(citation.getByTestId("cited-fact")).toHaveText(`${drive}: ${hybrid}`);
    await expect(citation).toContainText(FUEL_QUESTIONS[locale].registry);
  });
}

/** Spec 032 AC-7, spec 033 AC-12: a list price and a reverse camera question in each language,
 * each cited fact shown as its label and value. */
const EQUIPMENT_QUESTIONS = {
  en: {
    askLabel: "Ask about this car",
    askButton: "Ask",
    registry: "Ministry of Transport registry, data as of",
    questions: [
      {
        question: "What was the list price when new?",
        sentence: "The list price when new was ₪302,600.",
        quote: "List price when new (₪): 302,600",
      },
      { question: "Does it have a reverse camera?", sentence: "The car has a reverse camera.", quote: "Reverse camera: Yes" },
    ],
  },
  he: {
    askLabel: "שאלה על הרכב",
    askButton: "שליחה",
    registry: "מאגר משרד התחבורה, נתונים מתאריך",
    questions: [
      {
        question: "מה היה מחיר המחירון כשהרכב היה חדש?",
        sentence: "מחיר המחירון כחדש היה 302,600 ₪.",
        quote: "מחיר מחירון כחדש (₪): 302,600",
      },
      { question: "יש לרכב מצלמת רוורס?", sentence: "לרכב יש מצלמת רוורס.", quote: "מצלמת רוורס: כן" },
    ],
  },
};

for (const locale of LOCALES) {
  test(`spec 032 AC-7: answers from the list price and reverse camera facts name the registry in ${locale}`, async ({
    page,
  }) => {
    const equipment = EQUIPMENT_QUESTIONS[locale];
    await openSignedIn(page, BUYER_ACCOUNT, locale, LIVE_LISTING);
    for (const { question, sentence, quote } of equipment.questions) {
      await page.getByLabel(equipment.askLabel).fill(question);
      await page.getByRole("button", { name: equipment.askButton, exact: true }).click();

      const answered = questionItem(page, question);
      await expect(answered).toHaveAttribute("data-question-status", "answered");
      await expect(answered).toContainText(sentence);
      const citation = answered.locator('li[data-kind="fact"]');
      await expect(citation).toHaveCount(1);
      await expect(citation).toContainText(quote);
      await expect(citation).toContainText(equipment.registry);
    }
  });
}

/** Spec 031 AC-6: a two-part question the vehicle licence answers in part, in each language. */
const TYRE_QUESTIONS = {
  en: {
    question: "What rear tyre size is on the licence, and until when is it valid?",
    askLabel: "Ask about this car",
    askButton: "Ask",
    sentence: "The rear tyre size is 205/55R16.",
    source: "Vehicle licence, page 1",
    noteLabel: "Assistant's note",
    note: "The licence's validity date is not in the documents.",
    sentToSeller: "The part not answered was sent to the seller.",
    sellerStatement: "Seller's statement, not verified",
  },
  he: {
    question: "מה מידת הצמיג האחורי ברישיון, ועד מתי הוא בתוקף?",
    askLabel: "שאלה על הרכב",
    askButton: "שליחה",
    sentence: "מידת הצמיג האחורי היא 205/55R16.",
    source: "רישיון רכב, עמוד 1",
    noteLabel: "הערת העוזר",
    note: "תוקף הרישיון לא מופיע במסמכים.",
    sentToSeller: "החלק שלא נענה נשלח למוכר.",
    sellerStatement: "הצהרת המוכר, לא מאומתת",
  },
};

for (const locale of LOCALES) {
  test(`spec 031 AC-6: a partly answered question keeps its cited part, then shows the seller's reply, in ${locale}`, async ({
    page,
  }) => {
    const tyre = TYRE_QUESTIONS[locale];
    await openSignedIn(page, BUYER_ACCOUNT, locale, LIVE_LISTING);
    await page.getByLabel(tyre.askLabel).fill(tyre.question);
    await page.getByRole("button", { name: tyre.askButton, exact: true }).click();

    const partly = questionItem(page, tyre.question);
    await expect(partly).toHaveAttribute("data-question-status", "partly_answered");
    await expect(partly).toContainText(tyre.sentence);
    const citation = partly.locator('li[data-kind="document"]');
    await expect(citation).toContainText("צמיג אחורי 205/55R16");
    await expect(citation).toContainText(tyre.source);
    await expect(partly.getByTestId("unanswered-note")).toContainText(tyre.noteLabel);
    await expect(partly.getByTestId("unanswered-note")).toContainText(tyre.note);
    await expect(partly).toContainText(tyre.sentToSeller);

    await page.context().clearCookies();
    await signIn(page, SELLER_ACCOUNT, locale, "/me/listings");
    const waiting = questionItem(page, tyre.question);
    await expect(waiting).toHaveAttribute("data-question-status", "partly_answered");
    await waiting.getByLabel("התשובה שלך").fill("הרישיון בתוקף עד מרץ 2027.");
    await waiting.getByRole("button", { name: "פרסום התשובה" }).click();
    await expect(waiting.getByTestId("seller-reply")).toContainText("הרישיון בתוקף עד מרץ 2027.");

    await page.context().clearCookies();
    await openSignedIn(page, BUYER_ACCOUNT, locale, LIVE_LISTING);
    const replied = questionItem(page, tyre.question);
    await expect(replied).toHaveAttribute("data-question-status", "answered_by_seller");
    await expect(replied).toContainText(tyre.sentence);
    await expect(replied.locator('li[data-kind="document"]')).toContainText(tyre.source);
    await expect(replied.getByTestId("seller-reply")).toContainText(tyre.sellerStatement);
    await expect(replied.getByTestId("seller-reply")).toContainText("הרישיון בתוקף עד מרץ 2027.");
    await expect(replied.getByTestId("unanswered-note")).toHaveCount(0);
  });
}

/** Spec 034: the seller's buttons and the line that replaces "sent to the seller". */
const PUBLISH_AS_IS = {
  en: { publishAsIs: "Publish as is", publishReply: "Publish reply", addedNothing: "The seller did not add an answer to this part." },
  he: { publishAsIs: "פרסום כפי שהיא", publishReply: "פרסום התשובה", addedNothing: "המוכר לא הוסיף תשובה לחלק הזה." },
};

for (const locale of LOCALES) {
  const tyre = TYRE_QUESTIONS[locale];
  const words = PUBLISH_AS_IS[locale];

  test(`spec 034 AC-8, AC-10: the seller publishes a partial answer as is, and a visitor reads it, in ${locale}`, async ({
    page,
  }) => {
    await openSignedIn(page, BUYER_ACCOUNT, locale, LIVE_LISTING);
    await page.getByLabel(tyre.askLabel).fill(tyre.question);
    await page.getByRole("button", { name: tyre.askButton, exact: true }).click();
    await expect(questionItem(page, tyre.question)).toHaveAttribute("data-question-status", "partly_answered");

    await page.context().clearCookies();
    await openSignedIn(page, SELLER_ACCOUNT, locale, LIVE_LISTING);
    const partly = questionItem(page, tyre.question);
    await expect(partly.getByRole("button", { name: words.publishReply })).toBeVisible();
    await expect(questionItem(page, "האם יש שעבוד על הרכב?").getByRole("button", { name: words.publishAsIs })).toHaveCount(0);
    await partly.getByRole("button", { name: words.publishAsIs }).click();
    await expect(partly).toHaveAttribute("data-question-status", "accepted_by_seller");
    await expect(partly).toContainText(tyre.sentence);
    await expect(partly.getByTestId("unanswered-note")).toContainText(tyre.note);
    await expect(partly).toContainText(words.addedNothing);
    await expect(partly.getByRole("textbox")).toHaveCount(0);

    await page.context().clearCookies();
    await page.goto(`/${locale}${LIVE_LISTING}`);
    const published = questionItem(page, tyre.question);
    await expect(published).toHaveAttribute("data-question-status", "accepted_by_seller");
    await expect(published.locator('li[data-kind="document"]')).toContainText(tyre.source);
    await expect(published.getByTestId("unanswered-note")).toContainText(tyre.noteLabel);
    await expect(published.getByTestId("unanswered-note")).toContainText(tyre.note);
    await expect(published).toContainText(words.addedNothing);
    await expect(published.getByRole("button")).toHaveCount(0);
  });

  test(`spec 034 AC-9: on the awaiting-reply page Publish as is takes the card off the list, in ${locale}`, async ({ page }) => {
    await openSignedIn(page, BUYER_ACCOUNT, locale, LIVE_LISTING);
    await page.getByLabel(tyre.askLabel).fill(tyre.question);
    await page.getByRole("button", { name: tyre.askButton, exact: true }).click();
    await expect(questionItem(page, tyre.question)).toHaveAttribute("data-question-status", "partly_answered");

    await page.context().clearCookies();
    await openSignedIn(page, SELLER_ACCOUNT, locale, "/me/listings");
    const waiting = page.getByRole("region", { name: MANAGE[locale].awaiting });
    await expect(waiting.locator("li[data-question-status]")).toHaveCount(2);
    await questionItem(page, tyre.question).getByRole("button", { name: words.publishAsIs }).click();
    await expect(questionItem(page, tyre.question)).toHaveCount(0);
    await expect(waiting.locator("li[data-question-status]")).toHaveCount(1);
  });
}

/** 061E: Remove is named by its word and the question it removes. */
function removeName(word: string): RegExp {
  return new RegExp(`^${word} (?!question$)`);
}

/** Spec 033: the controls and dialog in each language. */
const MANAGE = {
  en: {
    remove: "Remove",
    dialog: "Remove this question?",
    confirm: "Remove question",
    cancel: "Cancel",
    editReply: "Edit reply",
    replyLabel: "Your reply",
    save: "Save reply",
    edited: "Edited",
    awaiting: "Questions waiting for your reply",
    awaitingEmpty: "No questions are waiting for your reply.",
  },
  he: {
    remove: "הסרה",
    dialog: "להסיר את השאלה?",
    confirm: "הסרת השאלה",
    cancel: "ביטול",
    editReply: "עריכת התשובה",
    replyLabel: "התשובה שלך",
    save: "שמירת התשובה",
    edited: "נערכה",
    awaiting: "שאלות שמחכות לתשובה שלך",
    awaitingEmpty: "אין שאלות שמחכות לתשובה שלך.",
  },
};

const ANSWERED_QUESTION = "Were there any insurance claims?";
const OTHER_ASKERS_QUESTION = "How many keys come with the car?";
const WAITING_QUESTION = "האם יש שעבוד על הרכב?";

for (const locale of LOCALES) {
  const words = MANAGE[locale];

  test(`spec 033 AC-9: the seller removes a question after confirming, and cancel keeps it, in ${locale}`, async ({ page }) => {
    await openSignedIn(page, SELLER_ACCOUNT, locale, LIVE_LISTING);
    const answered = questionItem(page, ANSWERED_QUESTION);
    await answered.getByRole("button", { name: removeName(words.remove) }).click();
    await page.getByRole("dialog", { name: words.dialog }).getByRole("button", { name: words.cancel }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(answered).toBeVisible();

    await answered.getByRole("button", { name: removeName(words.remove) }).click();
    await page.getByRole("dialog", { name: words.dialog }).getByRole("button", { name: words.confirm }).click();
    await expect(answered).toHaveCount(0);
    await expect(page.locator("li[data-question-status]")).toHaveCount(2);

    await page.reload();
    await expect(questionItem(page, ANSWERED_QUESTION)).toHaveCount(0);
  });

  test(`spec 033 AC-9: the asker sees Remove on their own question only, and a visitor sees none, in ${locale}`, async ({
    page,
  }) => {
    await openSignedIn(page, BUYER_ACCOUNT, locale, LIVE_LISTING);
    await expect(questionItem(page, ANSWERED_QUESTION).getByRole("button", { name: removeName(words.remove) })).toBeVisible();
    await expect(questionItem(page, OTHER_ASKERS_QUESTION).getByRole("button", { name: removeName(words.remove) })).toHaveCount(0);
    await expect(page.getByRole("button", { name: words.editReply })).toHaveCount(0);

    await page.context().clearCookies();
    await page.goto(`/${locale}${LIVE_LISTING}`);
    await expect(page.locator("li[data-question-status]").first()).toBeVisible();
    await expect(page.getByRole("button", { name: removeName(words.remove) })).toHaveCount(0);
    await expect(page.getByRole("button", { name: words.editReply })).toHaveCount(0);
  });

  test(`spec 033 AC-10: the seller edits a reply and sees it edited without a reload, in ${locale}`, async ({ page }) => {
    await openSignedIn(page, SELLER_ACCOUNT, locale, LIVE_LISTING);
    const replied = questionItem(page, OTHER_ASKERS_QUESTION);
    await replied.getByRole("button", { name: words.editReply }).click();
    await expect(replied.getByLabel(words.replyLabel)).toHaveValue("יש שני מפתחות.");
    await replied.getByLabel(words.replyLabel).fill("יש שלושה מפתחות.");
    await replied.getByRole("button", { name: words.save }).click();

    await expect(replied.getByTestId("seller-reply")).toContainText("יש שלושה מפתחות.");
    await expect(replied.getByTestId("reply-edited")).toContainText(words.edited);
    await expect(replied.getByLabel(words.replyLabel)).toHaveCount(0);
  });

  test(`spec 033 AC-11: on the awaiting-reply page the seller removes a question and it leaves the list, in ${locale}`, async ({
    page,
  }) => {
    await openSignedIn(page, SELLER_ACCOUNT, locale, "/me/listings");
    const waiting = page.getByRole("region", { name: words.awaiting });
    const question = waiting.locator("li[data-question-status]").filter({ hasText: WAITING_QUESTION });
    await question.getByRole("button", { name: removeName(words.remove) }).click();
    await page.getByRole("dialog", { name: words.dialog }).getByRole("button", { name: words.confirm }).click();
    await expect(question).toHaveCount(0);
    await expect(waiting).toContainText(words.awaitingEmpty);
  });
}

/** The 010c pages, each with the account that sees its question or reply boxes. */
const QUESTION_PAGES = [
  { name: "the listing page, as a buyer", path: LIVE_LISTING, account: BUYER_ACCOUNT },
  { name: "the listing page, as its seller", path: LIVE_LISTING, account: SELLER_ACCOUNT },
  { name: "my listings with questions waiting", path: "/me/listings", account: SELLER_ACCOUNT },
];

async function openQuestionPage(page: Page, locale: string, path: string, account: typeof BUYER_ACCOUNT) {
  await openSignedIn(page, account, locale, path);
  await expect(page.locator("li[data-question-status]").first()).toBeVisible();
  await openBadgeRows(page);
}

test.describe("AC-37: the pages with questions", () => {
  for (const locale of LOCALES) {
    for (const { name, path, account } of QUESTION_PAGES) {
      test(`AC-2: ${name} in ${locale} is in its own language`, async ({ page }) => {
        await openQuestionPage(page, locale, path, account);
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await expectOnlyItsOwnLanguage(page, locale);
      });

      test(`AC-17: axe finds nothing serious on ${name} in ${locale}`, async ({ page }) => {
        await openQuestionPage(page, locale, path, account);
        const results = await new AxeBuilder({ page }).analyze();
        const serious = results.violations.filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""));
        expect(serious.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(", ")}`)).toEqual([]);
      });
    }
  }

  test("AC-17: a question can be asked with the keyboard alone", async ({ page }) => {
    await openQuestionPage(page, "en", LIVE_LISTING, BUYER_ACCOUNT);
    const box = page.getByLabel("Ask about this car");
    for (let presses = 0; presses < 80 && !(await box.evaluate((input) => input === document.activeElement)); presses++) {
      await page.keyboard.press("Tab");
    }
    await expect(box).toBeFocused();
    await page.keyboard.type("Were there any claims?");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Ask" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("li[data-question-status]").first()).toContainText("Were there any claims?");
  });

  test.describe("AC-18: 360px wide", () => {
    test.use({ viewport: { width: 360, height: 740 } });

    for (const locale of LOCALES) {
      for (const { name, path, account } of QUESTION_PAGES) {
        test(`${name} in ${locale} does not scroll sideways`, async ({ page }) => {
          await openQuestionPage(page, locale, path, account);
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(overflow).toBe(0);
        });
      }
    }
  });
});
