"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { TextField } from "@/components/form/TextField";
import { ModelStatsPanel } from "@/components/listing/ModelStatsPanel";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import { lookUpPlate } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { PlateLookupOut, Problem } from "@/lib/api/types";
import { isPersonalImport, registryHasNoMileage } from "@/lib/car";
import { normalizePlate } from "@/lib/plate";
import { MileageEvidenceWarning } from "./MileageEvidenceWarning";
import { RegistryCarCard } from "./RegistryCarCard";

/** How long typing must pause before a complete plate is looked up, so an 8-digit plate is
 * not looked up at its seventh digit. */
export const LOOKUP_DELAY_MS = 600;

const INVALID_PLATE: Problem = { status: 422, code: "invalid_plate", request_id: null };

/** The lookup while no answer is shown: nothing asked yet, asking, or it failed. */
type LookupProgress = { kind: "idle" } | { kind: "looking" } | { kind: "problem"; problem: Problem };

/** The registry's answer for a plate, as the seller sees it (AC-20), with the mileage
 * warning for a car the registry has no reading for (spec 022 MU-10). */
function LookupResult({ result }: { result: PlateLookupOut }) {
  const t = useTranslations();
  if (result.outcome === "ok" && result.car && !isPersonalImport(result.car)) {
    return (
      <>
        <p role="status">{t("sell.found")}</p>
        <RegistryCarCard car={result.car} />
        {registryHasNoMileage(result.car) && <MileageEvidenceWarning />}
        <ModelStatsPanel car={result.car} stats={result.model_stats} />
      </>
    );
  }
  if (result.outcome === "ok_personal_import") {
    return <p role="status">{t.rich("sell.personal_import", { plate: result.plate, ...BIDI_TAGS })}</p>;
  }
  return <ProblemMessage problem={{ status: 422, code: result.outcome, request_id: null }} />;
}

interface PlateLookupProps {
  typed: string;
  /** The registry's answer for the typed plate, once there is one. */
  result: PlateLookupOut | null;
  onTyped: (typed: string) => void;
  onResult: (result: PlateLookupOut | null) => void;
}

/** W-3, L-2: the plate, looked up as soon as it has 7 or 8 digits (dashes and spaces
 * ignored), or when the seller asks. A plate of any other length is refused before any
 * request. The plate and the answer are held by the page, so they outlive a language switch. */
export function PlateLookup({ typed, result, onTyped, onResult }: PlateLookupProps) {
  const t = useTranslations("sell");
  const [progress, setProgress] = useState<LookupProgress>({ kind: "idle" });
  // The plate whose answer is awaited: an answer for any other plate is dropped.
  const latestPlate = useRef<string | null>(null);
  const pendingLookup = useRef<ReturnType<typeof setTimeout>>(undefined);

  async function lookUp(plate: string) {
    latestPlate.current = plate;
    onResult(null);
    setProgress({ kind: "looking" });
    try {
      const answer = await lookUpPlate(plate);
      if (latestPlate.current !== plate) return;
      setProgress({ kind: "idle" });
      onResult(answer);
    } catch (error) {
      if (latestPlate.current === plate) setProgress({ kind: "problem", problem: problemOf(error) });
    }
  }

  function onChange(value: string) {
    onTyped(value);
    latestPlate.current = null;
    setProgress({ kind: "idle" });
    onResult(null);
    clearTimeout(pendingLookup.current);
    const plate = normalizePlate(value);
    if (plate) pendingLookup.current = setTimeout(() => void lookUp(plate), LOOKUP_DELAY_MS);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearTimeout(pendingLookup.current);
    const plate = normalizePlate(typed);
    if (plate) void lookUp(plate);
    else setProgress({ kind: "problem", problem: INVALID_PLATE });
  }

  return (
    <div className="flex flex-col gap-4">
      <form className="flex flex-wrap items-start gap-2 gap-x-4" onSubmit={onSubmit} noValidate>
        <div className="flex-[1_1_200px]">
          <TextField
            label={t("plate_label")}
            hint={t("plate_hint")}
            name="plate"
            dir="ltr"
            inputMode="numeric"
            autoComplete="off"
            className="number"
            value={typed}
            onChange={(event) => onChange(event.target.value)}
          />
        </div>
        {/* Lined up with the input, below the label. */}
        <Button type="submit" variant="secondary" className="mt-6">
          {t("look_up")}
        </Button>
      </form>
      {progress.kind === "looking" && <p role="status">{t("looking_up")}</p>}
      {progress.kind === "problem" && <ProblemMessage problem={progress.problem} />}
      {result && <LookupResult result={result} />}
    </div>
  );
}
