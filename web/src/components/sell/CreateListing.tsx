"use client";

import { useEffect, useState } from "react";
import { useSignedInUser } from "@/components/session/useSignedInUser";
import type { PlateLookupOut } from "@/lib/api/types";
import { isPersonalImport } from "@/lib/car";
import { ListingForm } from "./ListingForm";
import { PlateLookup } from "./PlateLookup";
import { readSavedPlate, savePlate, type PlateEntry } from "./saved-sell-form";

const NO_PLATE: PlateEntry = { typed: "", result: null };

function isListable(result: PlateLookupOut | null): result is PlateLookupOut {
  return result?.outcome === "ok" || result?.outcome === "ok_personal_import";
}

/** The plate and, for a car that can be listed, the listing's details. Mounted only in the
 * browser, once the session is known, so the saved form can be read on the first render. */
function SellSteps() {
  const [entry, setEntry] = useState<PlateEntry>(() => readSavedPlate() ?? NO_PLATE);

  useEffect(() => savePlate(entry), [entry]);

  const { result } = entry;
  const car = result?.car && !isPersonalImport(result.car) ? result.car : null;
  return (
    <>
      <PlateLookup
        typed={entry.typed}
        result={result}
        onTyped={(typed) => setEntry((current) => ({ ...current, typed }))}
        onResult={(answer) => setEntry((current) => ({ ...current, result: answer }))}
      />
      {isListable(result) && <ListingForm key={result.plate} plate={result.plate} car={car} />}
    </>
  );
}

/** W-3, first half: the plate, then the listing's details. WS-5: both survive a language switch. */
export function CreateListing() {
  const user = useSignedInUser();
  return user ? <SellSteps /> : null;
}
