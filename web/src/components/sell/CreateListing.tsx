"use client";

import { useState } from "react";
import { useSignedInUser } from "@/components/session/useSignedInUser";
import type { PlateLookupOut } from "@/lib/api/types";
import { ListingForm } from "./ListingForm";
import { PlateLookup } from "./PlateLookup";

/** W-3, first half: the plate, then, for a car that can be listed, the listing's details. */
export function CreateListing() {
  const user = useSignedInUser();
  const [listable, setListable] = useState<PlateLookupOut | null>(null);
  if (!user) return null;
  return (
    <>
      <PlateLookup onListable={setListable} />
      {listable && <ListingForm key={listable.plate} plate={listable.plate} />}
    </>
  );
}
