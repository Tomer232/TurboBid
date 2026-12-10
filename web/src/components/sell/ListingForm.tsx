"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { TextField } from "@/components/form/TextField";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import { useFormats } from "@/i18n/format";
import { useRouter } from "@/i18n/navigation";
import { createListing } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { CarCard, ListingTextOut, Problem } from "@/lib/api/types";
import {
  createRequest,
  emptyFields,
  LANGUAGES,
  listingFieldProblems,
  mileageProblem,
  type FieldName,
  type FieldProblems,
  type Language,
  type ListingFields,
} from "@/lib/listing-fields";
import { PRICE_LIMIT_OF_CODE } from "@/lib/price-limits";
import { DurationField } from "./DurationField";
import { ListingText, type TextPart } from "./ListingText";
import { forgetSellForm, readSavedListing, saveListing, type SavedListing } from "./saved-sell-form";

/** Problems the form shows on a field rather than above the form (UI-5, AC-21). */
const FIELD_CODES: Partial<Record<string, FieldName>> = {
  reserve_below_start: "reserve_price",
  starting_price_too_low: "starting_price",
  starting_price_too_high: "starting_price",
  reserve_price_too_high: "reserve_price",
  mileage_below_registry: "mileage",
  custom_end_out_of_range: "custom_ends_at",
};

/** The field a server problem belongs to, when it belongs to one. */
function serverFieldProblems(problem: Problem): FieldProblems {
  const field = FIELD_CODES[problem.code];
  if (field) return { [field]: problem.code };
  return Object.fromEntries((problem.errors ?? []).map((error) => [error.field, error.message]));
}

/** The registry's last reading, which the mileage cannot go below (L-16). */
interface RegistryReading {
  km: number;
  date: string;
}

function registryReadingOf(car: CarCard | null): RegistryReading | null {
  if (car?.last_test_km == null || !car.last_test_date) return null;
  return { km: car.last_test_km, date: car.last_test_date };
}

function hasTextProblem(problems: FieldProblems, language: Language): boolean {
  return Boolean(problems[`title.${language}`] || problems[`description.${language}`]);
}

/** The tab to show after a check: the open one, unless only the other language has a problem. */
function tabToShow(problems: FieldProblems, open: Language): Language {
  if (hasTextProblem(problems, open)) return open;
  return LANGUAGES.find((language) => hasTextProblem(problems, language)) ?? open;
}

interface ListingFormProps {
  plate: string;
  /** The registry's card; null for a personal import, which has none. */
  car: CarCard | null;
}

/** W-3, L-1, NF-28: the listing's own details, checked against spec 001's limits before
 * sending. A created draft opens its seller page, where photos and documents are added.
 * WS-5: every field is saved for this tab as it is typed, so a language switch keeps it. */
export function ListingForm({ plate, car }: ListingFormProps) {
  const t = useTranslations("sell");
  const fieldErrors = useTranslations("field_errors");
  const formats = useFormats();
  const locale = useLocale();
  const router = useRouter();
  const [reading, setReading] = useState(() => registryReadingOf(car));
  const [saved, setSaved] = useState<SavedListing>(
    () => readSavedListing(plate) ?? { plate, fields: emptyFields(reading?.km ?? null), generated: null },
  );
  const [problems, setProblems] = useState<FieldProblems>({});
  const [serverProblem, setServerProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const [textLanguage, setTextLanguage] = useState<Language>(locale === "en" ? "en" : "he");
  const [textOpened, setTextOpened] = useState(false);
  const { fields, generated } = saved;
  const registryKm = reading?.km ?? null;

  useEffect(() => saveListing(saved), [saved]);

  function set<Name extends keyof ListingFields>(name: Name, value: ListingFields[Name]) {
    setSaved((current) => ({ ...current, fields: { ...current.fields, [name]: value } }));
  }

  function setMileage(value: string) {
    set("mileage", value);
    // The registry check runs as the seller types (below); an older problem no longer holds.
    setProblems((current) => ({ ...current, mileage: undefined }));
  }

  function editText(part: TextPart, language: Language, value: string) {
    setSaved((current) => ({
      ...current,
      fields: { ...current.fields, [part]: { ...current.fields[part], [language]: value } },
    }));
  }

  function keepWrittenText(text: ListingTextOut) {
    setSaved((current) => ({
      ...current,
      fields: { ...current.fields, title: text.title, description: text.description },
      generated: text,
    }));
  }

  function showServerMileageProblem(problem: Problem) {
    if (problem.last_test_km !== undefined && problem.last_test_date) {
      setReading({ km: problem.last_test_km, date: problem.last_test_date });
    }
    setProblems((current) => ({ ...current, mileage: problem.code }));
  }

  // WS-1: a mileage below the registry's reading is refused as soon as it is typed.
  const mileageCheck = mileageProblem(fields.mileage, registryKm);
  const shownProblems: FieldProblems =
    mileageCheck === "mileage_below_registry" ? { ...problems, mileage: problems.mileage ?? mileageCheck } : problems;

  function errorFor(name: FieldName): string | undefined {
    const key = shownProblems[name];
    if (key === undefined) return undefined;
    if (key === "mileage_below_registry") {
      return reading
        ? fieldErrors(key, { km: formats.number(reading.km), date: formats.date(reading.date) })
        : fieldErrors("invalid");
    }
    return fieldErrors.has(key) ? fieldErrors(key) : fieldErrors("invalid");
  }

  /** Spec 044 SP-5: a price outside its limits names the limit, isolated left to right. */
  function priceErrorFor(name: "starting_price" | "reserve_price"): ReactNode {
    const key = shownProblems[name];
    const limit = key === undefined ? undefined : PRICE_LIMIT_OF_CODE[key];
    if (key === undefined || limit === undefined) return errorFor(name);
    return fieldErrors.rich(key, { amount: formats.price(limit), ...BIDI_TAGS });
  }

  function textErrors(part: TextPart): Partial<Record<Language, string>> {
    return Object.fromEntries(
      LANGUAGES.map((language) => [language, errorFor(`${part}.${language}`) ?? (part === "title" ? errorFor("title") : undefined)]),
    );
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setServerProblem(null);
    const found = listingFieldProblems(fields, registryKm, Date.now());
    setProblems(found);
    // No title yet: the fields open, so the seller can type one (WS-4).
    if (found.title) setTextOpened(true);
    setTextLanguage(tabToShow(found, textLanguage));
    if (Object.keys(found).length > 0) return;
    setPending(true);
    try {
      const listing = await createListing(createRequest(plate, fields));
      forgetSellForm();
      router.push(`/sell/${listing.id}`);
    } catch (error) {
      const problem = problemOf(error);
      if (problem.code === "mileage_below_registry") showServerMileageProblem(problem);
      else setProblems(serverFieldProblems(problem));
      setServerProblem(FIELD_CODES[problem.code] ? null : problem);
      setPending(false);
    }
  }

  const validMileage = mileageCheck === null ? Number(fields.mileage) : null;
  const hasText = [fields.title, fields.description].some((text) => text.he !== "" || text.en !== "");
  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate aria-labelledby="details-heading">
      <h2 id="details-heading" className="type-h2">
        {t("details_heading")}
      </h2>
      {serverProblem && <ProblemMessage problem={serverProblem} />}
      <TextField
        label={t("mileage")}
        hint={reading ? t("mileage_registry_hint", { km: formats.number(reading.km), date: formats.date(reading.date) }) : undefined}
        name="mileage"
        type="number"
        inputMode="numeric"
        dir="ltr"
        className="number"
        value={fields.mileage}
        onChange={(event) => setMileage(event.target.value)}
        error={errorFor("mileage")}
      />
      <TextField
        label={t("starting_price")}
        name="starting_price"
        type="number"
        inputMode="numeric"
        dir="ltr"
        className="number"
        value={fields.starting_price}
        onChange={(event) => set("starting_price", event.target.value)}
        error={priceErrorFor("starting_price")}
      />
      <TextField
        label={t("reserve_price")}
        hint={t("reserve_hint")}
        name="reserve_price"
        type="number"
        inputMode="numeric"
        dir="ltr"
        className="number"
        value={fields.reserve_price}
        onChange={(event) => set("reserve_price", event.target.value)}
        error={priceErrorFor("reserve_price")}
      />
      <DurationField
        duration={fields.duration}
        customEndsAt={fields.custom_ends_at}
        customEndError={errorFor("custom_ends_at")}
        onDuration={(duration) => set("duration", duration)}
        onCustomEnd={(local) => set("custom_ends_at", local)}
      />
      <ListingText
        plate={plate}
        mileage={validMileage}
        text={{ title: fields.title, description: fields.description }}
        generated={generated}
        open={textOpened || generated !== null || hasText}
        language={textLanguage}
        errors={{ title: textErrors("title"), description: textErrors("description") }}
        onLanguage={setTextLanguage}
        onEdit={editText}
        onWritten={keepWrittenText}
        onOpen={() => setTextOpened(true)}
        onMileageProblem={showServerMileageProblem}
      />
      <Button type="submit" disabled={pending}>
        {pending ? t("creating") : t("create")}
      </Button>
    </form>
  );
}
