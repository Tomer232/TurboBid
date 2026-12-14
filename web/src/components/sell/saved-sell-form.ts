import type { ListingTextOut, PlateLookupOut, SellDraft } from "@/lib/api/types";
import { isPersonalImport } from "@/lib/car";
import { emptyFields, type ListingFields } from "@/lib/listing-fields";

/** WS-5: the sell form lives in this tab's session storage, so switching language, which loads
 * the page again under the other locale, keeps everything typed. Nothing goes into the URL, and
 * the storage is gone when the tab closes. */
const PLATE_KEY = "turbobid.sell.plate";
const LISTING_KEY = "turbobid.sell.listing";

/** The plate as typed and the registry's answer for it. */
export interface PlateEntry {
  typed: string;
  result: PlateLookupOut | null;
}

/** The listing's fields for one plate, and the text the model last wrote for them. */
export interface SavedListing {
  plate: string;
  fields: ListingFields;
  generated: ListingTextOut | null;
}

function read<T>(key: string): T | null {
  try {
    const saved = sessionStorage.getItem(key);
    return saved === null ? null : (JSON.parse(saved) as T);
  } catch {
    // Storage switched off or a value from an older build: start empty.
    return null;
  }
}

function write(key: string, value: unknown) {
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or switched off: the form still works, it just forgets on reload.
  }
}

export const readSavedPlate = () => read<PlateEntry>(PLATE_KEY);
export const savePlate = (entry: PlateEntry) => write(PLATE_KEY, entry);

/** The saved listing fields, only when they belong to this plate. */
export function readSavedListing(plate: string): SavedListing | null {
  const saved = read<SavedListing>(LISTING_KEY);
  return saved?.plate === plate ? saved : null;
}

export const saveListing = (saved: SavedListing) => write(LISTING_KEY, saved);

/** Spec 024 SW-9: the sell chat hands its car, its values and any description it had written
 * to the form, which opens with them filled in. 059E: a written title is not carried over. */
export function saveFromChat(lookup: PlateLookupOut, values: SellDraft, generated: ListingTextOut | null) {
  const registryKm = lookup.car && !isPersonalImport(lookup.car) ? (lookup.car.last_test_km ?? null) : null;
  const empty = emptyFields(registryKm);
  const typed = (value: number | undefined, otherwise: string) => (value === undefined ? otherwise : String(value));
  const fields: ListingFields = {
    ...empty,
    mileage: typed(values.mileage, empty.mileage),
    starting_price: typed(values.starting_price, ""),
    reserve_price: typed(values.reserve_price, ""),
    duration: values.duration ?? empty.duration,
    description: generated?.description ?? empty.description,
  };
  savePlate({ typed: lookup.plate, result: lookup });
  saveListing({ plate: lookup.plate, fields, generated });
}

/** Once the draft exists, the next listing starts from an empty form. */
export function forgetSellForm() {
  try {
    sessionStorage.removeItem(PLATE_KEY);
    sessionStorage.removeItem(LISTING_KEY);
  } catch {
    // Nothing was saved.
  }
}
