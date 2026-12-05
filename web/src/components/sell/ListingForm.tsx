"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { Field, TextField } from "@/components/form/TextField";
import formStyles from "@/components/form/form.module.css";
import { useRouter } from "@/i18n/navigation";
import { createListing } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { Duration, Problem } from "@/lib/api/types";
import {
  createRequest,
  DURATIONS,
  listingFieldProblems,
  type FieldProblems,
  type ListingFields,
} from "@/lib/listing-fields";
import styles from "./sell.module.css";

const EMPTY_FIELDS: ListingFields = {
  mileage: "",
  starting_price: "",
  reserve_price: "",
  duration: "7d",
  title: "",
  description: "",
};

/** The field a server problem belongs to, when it belongs to one (UI-5, AC-21). */
function serverFieldProblems(problem: Problem | null): FieldProblems {
  if (problem?.code === "reserve_below_start") return { reserve_price: "reserve_below_start" };
  return Object.fromEntries((problem?.errors ?? []).map((error) => [error.field, error.message]));
}

/** W-3, L-1, NF-28: the listing's own details, checked against spec 001's limits before
 * sending. A created draft opens its seller page, where photos and documents are added. */
export function ListingForm({ plate }: { plate: string }) {
  const t = useTranslations("sell");
  const fieldErrors = useTranslations("field_errors");
  const router = useRouter();
  const [fields, setFields] = useState(EMPTY_FIELDS);
  const [problems, setProblems] = useState<FieldProblems>({});
  const [serverProblem, setServerProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);

  function set(name: keyof ListingFields, value: string) {
    setFields((current) => ({ ...current, [name]: value }));
  }

  function errorFor(name: keyof ListingFields): string | undefined {
    const key = problems[name];
    if (key === undefined) return undefined;
    return fieldErrors.has(key) ? fieldErrors(key) : fieldErrors("invalid");
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setServerProblem(null);
    const found = listingFieldProblems(fields);
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    setPending(true);
    try {
      const listing = await createListing(createRequest(plate, fields));
      router.push(`/sell/${listing.id}`);
    } catch (error) {
      const problem = problemOf(error);
      setProblems(serverFieldProblems(problem));
      setServerProblem(problem.code === "reserve_below_start" ? null : problem);
      setPending(false);
    }
  }

  return (
    <form className={styles.step} onSubmit={onSubmit} noValidate aria-labelledby="details-heading">
      <h2 id="details-heading" className="type-h2">
        {t("details_heading")}
      </h2>
      {serverProblem && <ProblemMessage problem={serverProblem} />}
      <TextField
        label={t("mileage")}
        name="mileage"
        type="number"
        inputMode="numeric"
        dir="ltr"
        className={`${formStyles.input} number`}
        value={fields.mileage}
        onChange={(event) => set("mileage", event.target.value)}
        error={errorFor("mileage")}
      />
      <TextField
        label={t("starting_price")}
        name="starting_price"
        type="number"
        inputMode="numeric"
        dir="ltr"
        className={`${formStyles.input} number`}
        value={fields.starting_price}
        onChange={(event) => set("starting_price", event.target.value)}
        error={errorFor("starting_price")}
      />
      <TextField
        label={t("reserve_price")}
        hint={t("reserve_hint")}
        name="reserve_price"
        type="number"
        inputMode="numeric"
        dir="ltr"
        className={`${formStyles.input} number`}
        value={fields.reserve_price}
        onChange={(event) => set("reserve_price", event.target.value)}
        error={errorFor("reserve_price")}
      />
      <Field label={t("duration")} error={errorFor("duration")}>
        {(control) => (
          <select
            {...control}
            name="duration"
            value={fields.duration}
            onChange={(event) => set("duration", event.target.value as Duration)}
          >
            {DURATIONS.map((duration) => (
              <option key={duration} value={duration}>
                {t(`durations.${duration}`)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <TextField
        label={t("listing_title")}
        hint={t("listing_title_hint")}
        name="title"
        dir="auto"
        value={fields.title}
        onChange={(event) => set("title", event.target.value)}
        error={errorFor("title")}
      />
      <Field label={t("description")} error={errorFor("description")}>
        {(control) => (
          <textarea
            {...control}
            name="description"
            dir="auto"
            rows={5}
            value={fields.description}
            onChange={(event) => set("description", event.target.value)}
          />
        )}
      </Field>
      <button type="submit" className={formStyles.primaryButton} disabled={pending}>
        {pending ? t("creating") : t("create")}
      </button>
    </form>
  );
}
