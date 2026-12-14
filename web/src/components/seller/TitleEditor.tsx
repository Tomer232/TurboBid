"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { TextField } from "@/components/form/TextField";
import { Foreign } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import { updateListing } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { LocalizedText, Problem, SellerListingOut, TitleOverridesIn } from "@/lib/api/types";
import type { Language } from "@/lib/listing-fields";
import { changedOverrides, serverTitleProblems, titleProblem } from "@/lib/title-edit";

/** The page's language first, as the description tabs order them (WS-3). */
function languageOrder(locale: string): Language[] {
  return locale === "en" ? ["en", "he"] : ["he", "en"];
}

/** What Edit title reads of the draft: its id and its title in each language. */
export type TitledListing = Pick<SellerListingOut, "id" | "title" | "title_source" | "title_automatic">;

interface TitleEditorProps {
  listing: TitledListing;
  onSaved: (listing: SellerListingOut) => void;
}

/** 059E AT-5: Edit title, only in the draft's preview and collapsed until asked for. Each
 * language saves, cancels or returns to its automatic title on its own; a problem keeps the
 * typed text so the seller can fix it or cancel. Declining to edit never blocks anything. */
export function TitleEditor({ listing, onSaved }: TitleEditorProps) {
  const t = useTranslations("title_editor");
  const fieldErrors = useTranslations("field_errors");
  const locale = useLocale();
  const panelId = useId();
  const [typed, setTyped] = useState<LocalizedText | null>(null);
  const [problems, setProblems] = useState<Partial<Record<Language, string>>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const sources = listing.title_source ?? { he: "legacy", en: "legacy" };

  function open() {
    setTyped(listing.title);
    setProblems({});
    setProblem(null);
    setSaved(false);
  }

  function cancel() {
    setTyped(null);
    setProblems({});
    setProblem(null);
  }

  async function send(overrides: TitleOverridesIn) {
    setPending(true);
    setProblem(null);
    try {
      onSaved(await updateListing(listing.id, { title_overrides: overrides }));
      setTyped(null);
      setProblems({});
      setSaved(true);
    } catch (error) {
      const found = problemOf(error);
      const perLanguage = serverTitleProblems(found);
      setProblems(perLanguage);
      setProblem(Object.keys(perLanguage).length > 0 ? null : found);
    } finally {
      setPending(false);
    }
  }

  function save() {
    if (typed === null) return;
    const overrides = changedOverrides(typed, listing.title);
    const found = Object.fromEntries(
      Object.entries(overrides).flatMap(([language, text]) => {
        const key = titleProblem(text ?? "");
        return key ? [[language, key]] : [];
      }),
    );
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    if (Object.keys(overrides).length === 0) {
      cancel();
      return;
    }
    void send(overrides);
  }

  if (typed === null) {
    return (
      <div className="flex flex-wrap items-center gap-2 gap-x-4">
        <Button type="button" variant="secondary" onClick={open}>
          {t("edit")}
        </Button>
        {saved && <p role="status">{t("saved")}</p>}
        {problem && <ProblemMessage problem={problem} />}
      </div>
    );
  }

  return (
    <section id={panelId} className="flex flex-col gap-4" aria-labelledby={`${panelId}-heading`}>
      <h3 id={`${panelId}-heading`} className="type-body">
        <strong>{t("heading")}</strong>
      </h3>
      <p className="type-body-sm text-ink-muted">{t("intro")}</p>
      {problem && <ProblemMessage problem={problem} />}
      {languageOrder(locale).map((language) => {
        const problemKey = problems[language];
        return (
          <div key={language} className="flex flex-col gap-2">
            <TextField
              label={t(`languages.${language}`)}
              hint={`${t(`sources.${sources[language]}`)}. ${t("hint")}`}
              name={`title_overrides.${language}`}
              lang={language}
              dir={language === "he" ? "rtl" : "ltr"}
              value={typed[language]}
              onChange={(event) => setTyped({ ...typed, [language]: event.target.value })}
              error={problemKey && (fieldErrors.has(problemKey) ? fieldErrors(problemKey) : fieldErrors("invalid"))}
            />
            {sources[language] !== "automatic" && (
              <div className="flex flex-wrap items-center gap-2 gap-x-4">
                {listing.title_automatic && (
                  <p className="type-body-sm text-ink-muted">
                    {t("automatic_value")} <Foreign>{listing.title_automatic[language]}</Foreign>
                  </p>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  onClick={() => void send({ [language]: null })}
                >
                  {t("restore")}
                </Button>
              </div>
            )}
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2 gap-x-4">
        <Button type="button" disabled={pending} onClick={save}>
          {pending ? t("saving") : t("save")}
        </Button>
        <Button type="button" variant="secondary" disabled={pending} onClick={cancel}>
          {t("cancel")}
        </Button>
      </div>
    </section>
  );
}
