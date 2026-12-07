"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { Field, TextField } from "@/components/form/TextField";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { writeListingText } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { ListingTextOut, LocalizedText, Problem } from "@/lib/api/types";
import type { Language } from "@/lib/listing-fields";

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
    <section className="flex flex-col gap-4" aria-labelledby="listing-text-heading">
      <h3 id="listing-text-heading" className="type-body">
        <strong>{t("heading")}</strong>
      </h3>
      <p className="type-body-sm text-ink-muted">{t("intro")}</p>
      <ButtonRow>
        <Button type="button" variant="secondary" disabled={mileage === null || busy} onClick={askToWrite}>
          {generated ? t("rewrite") : t("write")}
        </Button>
        {mileage === null && <p className="type-body-sm text-ink-muted">{t("needs_mileage")}</p>}
      </ButtonRow>
      {writing.kind === "confirming" && (
        // Writing again would replace the seller's own text: asked in place, on a quiet fill.
        <Card role="group" aria-labelledby="rewrite-confirm" className="gap-2 bg-surface-2 p-4">
          <p id="rewrite-confirm">{t("confirm")}</p>
          <ButtonRow>
            <Button type="button" variant="secondary" onClick={() => void write()}>
              {t("confirm_yes")}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setWriting({ kind: "idle" })}>
              {t("confirm_no")}
            </Button>
          </ButtonRow>
        </Card>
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

function ButtonRow({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2 gap-x-4">{children}</div>;
}

/** The page's language first (WS-3). */
function tabOrder(locale: string): Language[] {
  return locale === "en" ? ["en", "he"] : ["he", "en"];
}

/** Two tabs, one per language, each with that language's title and description. Only the
 * chosen language's fields are on the page; the other's text is kept by the form. The arrow
 * keys move between the tabs. */
function LanguageTabs({ text, language, errors, onLanguage, onEdit }: ListingTextProps) {
  const t = useTranslations();
  const order = tabOrder(useLocale());
  return (
    <Tabs value={language} onValueChange={(value) => onLanguage(value as Language)}>
      <TabsList aria-label={t("sell.text.languages_label")}>
        {order.map((tab) => (
          <TabsTrigger key={tab} value={tab}>
            {t(`sell.text.languages.${tab}`)}
          </TabsTrigger>
        ))}
      </TabsList>
      {order.map((tab) => (
        // `flex` would otherwise show the other language's empty, hidden panel and its gap.
        <TabsContent key={tab} value={tab} className="flex flex-col gap-4 data-[state=inactive]:hidden">
          <TextField
            label={t("sell.listing_title")}
            hint={t("sell.listing_title_hint")}
            name={`title.${tab}`}
            lang={tab}
            dir={tab === "he" ? "rtl" : "ltr"}
            value={text.title[tab]}
            onChange={(event) => onEdit("title", tab, event.target.value)}
            error={errors.title[tab]}
          />
          <Field label={t("sell.description")} hint={t("sell.text.copy_hint")} error={errors.description[tab]}>
            {(control) => (
              <Textarea
                {...control}
                name={`description.${tab}`}
                lang={tab}
                dir={tab === "he" ? "rtl" : "ltr"}
                rows={5}
                value={text.description[tab]}
                onChange={(event) => onEdit("description", tab, event.target.value)}
              />
            )}
          </Field>
        </TabsContent>
      ))}
    </Tabs>
  );
}
