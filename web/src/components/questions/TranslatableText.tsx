"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { useSession } from "@/components/session/SessionProvider";
import { Foreign } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import { translateQuestion } from "@/lib/api/listing-browser";
import type { QuestionLanguage, TranslationPart } from "@/lib/api/types";

// The question card clips its overflow, so a label narrower than 44px, such as Hebrew Translate,
// gets a 44px wide box of its own instead of a tap area that would grow past the card's edge.
const ACTION = "min-w-11 justify-start";

interface TranslatableTextProps {
  questionId: string;
  part: TranslationPart;
  /** The text as its author wrote it. */
  text: string;
  /** False when the text is known to be in the site language already. */
  mayNeedTranslation: boolean;
  className: string;
  /** The text's id, for a control elsewhere that names it; generated when left out. */
  textId?: string;
}

/** Spec 040b TR-1, TR-2: user-written text as written, with Translate for a signed-in user.
 * 061E: the button is named by its word and the text it acts on, so each one on the page is
 * told apart from the others.
 * The translation replaces the text in place; Show original switches back with no request.
 * A translation is kept for the page's lifetime, so pressing Translate again reuses it. */
export function TranslatableText({ questionId, part, text, mayNeedTranslation, className, textId }: TranslatableTextProps) {
  const t = useTranslations("questions");
  const locale = useLocale() as QuestionLanguage;
  const { user } = useSession();
  const [translation, setTranslation] = useState<{ locale: string; text: string } | null>(null);
  const [showsTranslation, setShowsTranslation] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const generatedId = useId();
  const id = textId ?? generatedId;
  const labelId = useId();
  const translated = showsTranslation && translation?.locale === locale ? translation.text : null;

  async function translate() {
    setFailed(false);
    if (translation?.locale === locale) {
      setShowsTranslation(true);
      return;
    }
    setPending(true);
    try {
      const result = await translateQuestion(questionId, part, locale);
      setTranslation({ locale, text: result.text });
      setShowsTranslation(true);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <p id={id} dir="auto" className={className}>
        {translated === null ? text : <Foreign>{translated}</Foreign>}
      </p>
      {user && mayNeedTranslation && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {translated === null ? (
            <Button type="button" variant="quiet" size="inline" className={ACTION} disabled={pending} aria-labelledby={`${labelId} ${id}`} onClick={() => void translate()}>
              <span id={labelId}>{pending ? t("translating") : t("translate")}</span>
            </Button>
          ) : (
            <Button type="button" variant="quiet" size="inline" className={ACTION} aria-labelledby={`${labelId} ${id}`} onClick={() => setShowsTranslation(false)}>
              <span id={labelId}>{t("show_original")}</span>
            </Button>
          )}
          {failed && (
            <p role="alert" className="type-body-sm text-flag">
              {t("translate_failed")}
            </p>
          )}
        </div>
      )}
    </>
  );
}
