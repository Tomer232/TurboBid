import type { IntakeTerms } from "./draft-writes";
import type { ReadingSource } from "./seller-intake";

/** 065B: which car this tab is selling, so a reload or a sign-in return carries on with it.
 * The draft itself lives on the server; the tab keeps only the plate it started with (the
 * draft does not return it), the draft's ID and, before sign-in, the terms typed so far. */
const KEY = "turbobid.sell.intake";

export interface StoredIntake {
  /** The account it belongs to; null for a visitor not signed in yet. */
  account: string | null;
  plate: string;
  intakeId: string | null;
  /** Only while signed out: terms waiting for the first save after sign-in. */
  terms: IntakeTerms;
  /** 065D: whether the saved km were typed, read from a meter or the registry's last-test reading,
   * so removing that meter after a reload clears only km that came from it, and the registry's
   * reading is not announced again (B3). */
  readingSource?: ReadingSource | null;
}

export function readStoredIntake(): StoredIntake | null {
  try {
    const saved = sessionStorage.getItem(KEY);
    return saved === null ? null : (JSON.parse(saved) as StoredIntake);
  } catch {
    // Storage switched off or unreadable: start from nothing.
    return null;
  }
}

export function storeIntake(intake: StoredIntake | null): void {
  try {
    if (intake === null) sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, JSON.stringify(intake));
  } catch {
    // Storage full or switched off: the draft is still saved, the tab just will not resume it.
  }
}

/** The seller deleted the listing or draft `id`: Sell no longer comes back to its car. */
export function forgetStoredIntake(id: string): void {
  if (readStoredIntake()?.intakeId === id) storeIntake(null);
}
