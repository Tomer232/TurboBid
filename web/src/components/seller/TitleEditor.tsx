"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { TextField } from "@/components/form/TextField";
import { Foreign } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import { updateListing } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { Problem, SellerListingOut, TitleOverridesIn } from "@/lib/api/types";
import type { Language } from "@/lib/listing-fields";
import { adoptServerTitles, changedOverrides, serverTitleProblems, titleProblem, type TitleEdit } from "@/lib/title-edit";

/** The page's language first, as the description tabs order them (WS-3). */
function languageOrder(locale: string): Language[] {
  return locale === "en" ? ["en", "he"] : ["he", "en"];
}

/** What Edit title reads of the draft: its id and its title in each language. */
export type TitledListing = Pick<SellerListingOut, "id" | "title" | "title_source" | "title_automatic">;

/** The edit left open after `restoring` came back as `fresh`: the restored language and any the
 * seller left untouched show the fresh titles, an edit stays as typed, and from now on edits are
 * measured against `fresh`. */
function restoredEdit(edit: TitleEdit, restoring: Language, fresh: TitledListing): TitleEdit {
  const restored = {
    typed: { ...edit.typed, [restoring]: fresh.title[restoring] },
    baseline: { ...edit.baseline, [restoring]: fresh.title[restoring] },
  };
  return { typed: adoptServerTitles(restored, fresh.title).typed, baseline: fresh.title };
}

interface TitleEditorProps {
  listing: TitledListing;
  onSaved: (listing: SellerListingOut) => void;
}

/** 059E AT-5: Edit title, only in the draft's preview and collapsed until asked for. Each
 * language saves, cancels or returns to its automatic title on its own; a problem keeps the
 * typed text so the seller can fix it or cancel. Declining to edit never blocks anything.
 * While a request is out the fields and actions are locked, and an answer that comes back after
 * the editor is gone (the chat reset, another draft or account) is dropped. Parents key the
 * editor by draft so it never outlives the draft it edits. Only what the seller changed here is
 * an edit: a language left untouched shows the newest stored title, even one written elsewhere. */
export function TitleEditor({ listing, onSaved }: TitleEditorProps) {
  const t = useTranslations("title_editor");
  const fieldErrors = useTranslations("field_errors");
  const locale = useLocale();
  const panelId = useId();
  const [editing, setEditing] = useState<TitleEdit | null>(null);
  const [problems, setProblems] = useState<Partial<Record<Language, string>>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  // The latest answer to this editor's own request, used until the parent passes a newer
  // listing: the draft page re-reads the listing after a save, the chat passes the answer on.
  const [answer, setAnswer] = useState<{ after: TitledListing; listing: TitledListing } | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const current = answer?.after === listing ? answer.listing : listing;
  const sources = current.title_source ?? { he: "legacy", en: "legacy" };
  const edit = editing && adoptServerTitles(editing, current.title);

  function open() {
    setEditing({ typed: current.title, baseline: current.title });
    setProblems({});
    setProblem(null);
    setSaved(false);
  }

  function cancel() {
    setEditing(null);
    setProblems({});
    setProblem(null);
  }

  /** Saves `overrides`. After a restore, an unsaved edit to the other language stays open,
   * exactly as typed, with the restored title beside it; otherwise the panel closes. */
  async function send(overrides: TitleOverridesIn, restoring?: Language) {
    if (edit === null) return;
    const fields = edit;
    const requestedFrom = listing;
    setPending(true);
    setProblem(null);
    setSaved(false);
    try {
      const fresh = await updateListing(current.id, { title_overrides: overrides });
      if (!mounted.current) return;
      onSaved(fresh);
      setAnswer({ after: requestedFrom, listing: fresh });
      const outstanding = restoring && restoredEdit(fields, restoring, fresh);
      if (outstanding && Object.keys(changedOverrides(outstanding.typed, outstanding.baseline)).length > 0) {
        setEditing(outstanding);
        setProblems((found) => Object.fromEntries(Object.entries(found).filter(([language]) => language !== restoring)));
      } else {
        setEditing(null);
        setProblems({});
      }
      setSaved(true);
    } catch (error) {
      if (!mounted.current) return;
      const found = problemOf(error);
      const perLanguage = serverTitleProblems(found);
      setProblems(perLanguage);
      setProblem(Object.keys(perLanguage).length > 0 ? null : found);
    } finally {
      if (mounted.current) setPending(false);
    }
  }

  function save() {
    if (edit === null) return;
    const overrides = changedOverrides(edit.typed, edit.baseline);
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

  if (edit === null) {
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
    <section id={panelId} className="flex flex-col gap-4" aria-labelledby={`${panelId}-heading`} aria-busy={pending}>
      <h3 id={`${panelId}-heading`} className="type-body">
        <strong>{t("heading")}</strong>
      </h3>
      <p className="type-body-sm text-ink-muted">{t("intro")}</p>
      {problem && <ProblemMessage problem={problem} />}
      {saved && <p role="status">{t("saved")}</p>}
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
              value={edit.typed[language]}
              readOnly={pending}
              onChange={(event) => setEditing({ ...edit, typed: { ...edit.typed, [language]: event.target.value } })}
              error={problemKey && (fieldErrors.has(problemKey) ? fieldErrors(problemKey) : fieldErrors("invalid"))}
            />
            {sources[language] !== "automatic" && (
              <div className="flex flex-wrap items-center gap-2 gap-x-4">
                {current.title_automatic && (
                  <p className="type-body-sm text-ink-muted">
                    {t("automatic_value")} <Foreign>{current.title_automatic[language]}</Foreign>
                  </p>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  aria-label={t(`restore_language.${language}`)}
                  onClick={() => void send({ [language]: null }, language)}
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
