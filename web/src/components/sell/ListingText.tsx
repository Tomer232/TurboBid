"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type KeyboardEvent } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { Field, TextField } from "@/components/form/TextField";
import formStyles from "@/components/form/form.module.css";
import { writeListingText } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { ListingTextOut, LocalizedText, Problem } from "@/lib/api/types";
import { LANGUAGES, type Language } from "@/lib/listing-fields";
import styles from "./sell.module.css";

export type TextPart = "title" | "description";

interface ListingTextProps {
  plate: string;
  /** The mileage to write for, or null while the mileage field is not valid. */
  mileage: number | null;
  text: ListingTextOut;
  /** What the model last wrote, to tell whether the seller has changed it since. */
  generated: ListingTextOut | null;
  /** Whether the title and description fields are shown. */
  open: boolean;
  language: Language;
  /** The sentence for each field's error, by part and language. */
  errors: Record<TextPart, Partial<Record<Language, string>>>;
  onLanguage: (language: Language) => void;
  onEdit: (part: TextPart, language: Language, value: string) => void;
  onWritten: (text: ListingTextOut) => void;
  /** No text came back: the fields open so the seller can type it (WS-4). */
  onOpen: () => void;
  /** The text route refused the mileage (LS-8): the mileage field says why. */
  onMileageProblem: (problem: Problem) => void;
}

type Writing = { kind: "idle" } | { kind: "confirming" } | { kind: "writing" } | { kind: "problem"; problem: Problem };

function sameText(first: LocalizedText, second: LocalizedText): boolean {
  return first.he === second.he && first.en === second.en;
}

/** AC-24: text the seller would lose by writing again: typed by hand, or changed since the model wrote it. */
function hasOwnChanges(text: ListingTextOut, generated: ListingTextOut | null): boolean {
  const typedAnything = [text.title, text.description].some((part) => part.he !== "" || part.en !== "");
  if (!typedAnything) return false;
  return generated === null || !sameText(text.title, generated.title) || !sameText(text.description, generated.description);
}

/** L-15, WS-3, WS-4: the model writes the title and description in both languages; the seller
 * edits either language in its own tab, the page's language first, or types them when no text
 * comes back. */
export function ListingText(props: ListingTextProps) {
  const { plate, mileage, text, generated, open, onWritten, onOpen, onMileageProblem } = props;
  const t = useTranslations("sell.text");
  const [writing, setWriting] = useState<Writing>({ kind: "idle" });

  async function write() {
    if (mileage === null) return;
    setWriting({ kind: "writing" });
    try {
      onWritten(await writeListingText({ plate, mileage }));
      setWriting({ kind: "idle" });
    } catch (error) {
      const problem = problemOf(error);
      if (problem.code === "mileage_below_registry") {
        setWriting({ kind: "idle" });
        onMileageProblem(problem);
        return;
      }
      setWriting({ kind: "problem", problem });
      onOpen();
    }
  }

  function askToWrite() {
    if (hasOwnChanges(text, generated)) setWriting({ kind: "confirming" });
    else void write();
  }

  const busy = writing.kind === "writing" || writing.kind === "confirming";
  return (
    <section className={styles.step} aria-labelledby="listing-text-heading">
      <h3 id="listing-text-heading" className="type-body">
        <strong>{t("heading")}</strong>
      </h3>
      <p className={`${formStyles.hint} type-body-sm`}>{t("intro")}</p>
      <div className={styles.actions}>
        <button type="button" className={formStyles.secondaryButton} disabled={mileage === null || busy} onClick={askToWrite}>
          {generated ? t("rewrite") : t("write")}
        </button>
        {mileage === null && <p className={`${formStyles.hint} type-body-sm`}>{t("needs_mileage")}</p>}
      </div>
      {writing.kind === "confirming" && (
        <div role="group" aria-labelledby="rewrite-confirm" className={styles.confirm}>
          <p id="rewrite-confirm">{t("confirm")}</p>
          <div className={styles.actions}>
            <button type="button" className={formStyles.secondaryButton} onClick={() => void write()}>
              {t("confirm_yes")}
            </button>
            <button type="button" className={formStyles.secondaryButton} onClick={() => setWriting({ kind: "idle" })}>
              {t("confirm_no")}
            </button>
          </div>
        </div>
      )}
      {writing.kind === "writing" && <p role="status">{t("writing")}</p>}
      {writing.kind === "problem" && (
        <>
          <ProblemMessage problem={writing.problem} />
          <p>{t("type_yourself")}</p>
        </>
      )}
      {open && <LanguageTabs {...props} />}
    </section>
  );
}

/** The page's language first (WS-3). */
function tabOrder(locale: string): Language[] {
  return locale === "en" ? ["en", "he"] : ["he", "en"];
}

/** Two tabs, one per language, each with that language's title and description. Only the
 * chosen language's fields are on the page; the other's text is kept by the form. */
function LanguageTabs({ text, language, errors, onLanguage, onEdit }: ListingTextProps) {
  const t = useTranslations();
  const id = useId();
  const order = tabOrder(useLocale());

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>) {
    // With two tabs, either arrow key moves to the other one.
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const other = LANGUAGES.find((candidate) => candidate !== language) ?? language;
    onLanguage(other);
    document.getElementById(`${id}-tab-${other}`)?.focus();
  }

  return (
    <div className={styles.textTabs}>
      <div role="tablist" aria-label={t("sell.text.languages_label")} className={styles.tabList}>
        {order.map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            id={`${id}-tab-${tab}`}
            aria-selected={tab === language}
            aria-controls={`${id}-panel`}
            tabIndex={tab === language ? 0 : -1}
            className={styles.tab}
            onClick={() => onLanguage(tab)}
            onKeyDown={onTabKey}
          >
            {t(`sell.text.languages.${tab}`)}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${language}`} className={styles.step}>
        <TextField
          label={t("sell.listing_title")}
          hint={t("sell.listing_title_hint")}
          name={`title.${language}`}
          lang={language}
          dir={language === "he" ? "rtl" : "ltr"}
          value={text.title[language]}
          onChange={(event) => onEdit("title", language, event.target.value)}
          error={errors.title[language]}
        />
        <Field label={t("sell.description")} hint={t("sell.text.copy_hint")} error={errors.description[language]}>
          {(control) => (
            <textarea
              {...control}
              name={`description.${language}`}
              lang={language}
              dir={language === "he" ? "rtl" : "ltr"}
              rows={5}
              value={text.description[language]}
              onChange={(event) => onEdit("description", language, event.target.value)}
            />
          )}
        </Field>
      </div>
    </div>
  );
}
