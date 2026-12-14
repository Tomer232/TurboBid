"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { saveFromChat } from "@/components/sell/saved-sell-form";
import { Foreign } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useRouter } from "@/i18n/navigation";
import { createListing, writeListingText } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type {
  CarCard,
  ListingCreateIn,
  ListingTextOut,
  PersonalImportCard,
  Problem,
  RequiredSellField,
  SellDraft,
  SellerListingOut,
} from "@/lib/api/types";
import { carName, isPersonalImport } from "@/lib/car";
import { inLocale } from "@/lib/localized-text";
import { DraftValues, type ValueRow } from "./DraftValues";

/** A draft with nothing missing: listing-service says `ready` only then (SL-5.9). */
export type ReadyDraft = SellDraft & Required<Pick<SellDraft, RequiredSellField>>;

/** The optional description: being written, written, or not to be had here. */
type ListingText = { kind: "writing" } | { kind: "written"; text: ListingTextOut } | { kind: "none" };

/** 059E AT-4: no title, so listing-service gives the draft its automatic one; the description
 * goes along only when it was written in time. */
function createRequest(draft: ReadyDraft, text: ListingText): ListingCreateIn {
  return {
    plate: draft.plate,
    mileage: draft.mileage,
    starting_price: draft.starting_price,
    reserve_price: draft.reserve_price ?? null,
    duration: draft.duration,
    custom_ends_at: null,
    description: text.kind === "written" ? text.text.description : {},
  };
}

interface SellSummaryProps {
  draft: ReadyDraft;
  car: CarCard | PersonalImportCard;
  onCreated: (listing: SellerListingOut) => void;
}

/** Spec 024 SW-8, SW-9, Q-17, 059E AT-5: everything the listing will say, then "Create draft".
 * The draft never waits for the description 021's route writes: a slow, failed or unsupported
 * description leaves it empty, and the title always comes from the registry. "Continue in the
 * form" stays as the older path. */
export function SellSummary({ draft, car, onCreated }: SellSummaryProps) {
  const t = useTranslations("sell_chat");
  const sell = useTranslations("sell");
  const locale = useLocale();
  const router = useRouter();
  const writable = !isPersonalImport(car);
  const [text, setText] = useState<ListingText>(writable ? { kind: "writing" } : { kind: "none" });
  const [creating, setCreating] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const { plate, mileage } = draft;

  useEffect(() => {
    if (!writable) return;
    let current = true;
    writeListingText({ plate, mileage }).then(
      (written) => current && setText({ kind: "written", text: written }),
      () => current && setText({ kind: "none" }),
    );
    return () => {
      current = false;
    };
  }, [writable, plate, mileage]);

  async function create() {
    setCreating(true);
    setProblem(null);
    try {
      onCreated(await createListing(createRequest(draft, text)));
    } catch (error) {
      setProblem(problemOf(error));
      setCreating(false);
    }
  }

  function continueInForm() {
    const outcome = writable ? "ok" : "ok_personal_import";
    saveFromChat({ outcome, plate, car }, draft, text.kind === "written" ? text.text : null);
    router.push("/sell");
  }

  const name = carName(car, locale);
  const carRow: ValueRow[] = name ? [[t("values.car"), <Foreign key="car">{name}</Foreign>]] : [];
  const textRows: ValueRow[] =
    text.kind === "written"
      ? [[t("values.description"), <Foreign key="description">{inLocale(text.text.description, locale)}</Foreign>]]
      : [];

  return (
    <Card role="region" aria-labelledby="sell-summary-heading" className="gap-3 border-ink p-4">
      <h2 id="sell-summary-heading" className="type-h2">
        {t("summary_heading")}
      </h2>
      <p>{t("summary_intro")}</p>
      <DraftValues draft={draft} before={carRow} after={textRows} />
      <p>{t("title_from_registry")}</p>
      {text.kind === "writing" && <p role="status">{sell("text.writing")}</p>}
      {text.kind === "none" && <p>{writable ? t("text_failed") : t("personal_import")}</p>}
      {problem && <ProblemMessage problem={problem} />}
      <div className="flex flex-wrap gap-2 gap-x-4">
        <Button type="button" disabled={creating} onClick={() => void create()}>
          {creating ? sell("creating") : sell("create")}
        </Button>
        <Button type="button" variant="secondary" onClick={continueInForm}>
          {t("continue_in_form")}
        </Button>
      </div>
    </Card>
  );
}
