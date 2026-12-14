import { useEffect, useRef } from "react";
import { useSession } from "@/components/session/SessionProvider";
import type { AnnouncementAction, AnnouncementState, PersonalChoices } from "./announcement-state";

/** The banner choices (mode, closed cars, 056I's watch) made in this page, and whose they are.
 * Kept in the page's memory only: they outlive a remount of the provider (a locale change, a
 * sign-in) and are gone after a full reload, when nothing can prove who made them. */
export interface TabChoices {
  /** Records the account now using the tab (null for a guest) and returns the one that made the
   * choices: undefined when no session check has answered in this page yet. */
  claim(account: string | null): string | null | undefined;
  saved(): PersonalChoices | null;
  remember(choices: PersonalChoices | null): void;
}

export function newTabChoices(): TabChoices {
  let owner: string | null | undefined;
  let choices: PersonalChoices | null = null;
  return {
    claim(account) {
      const previous = owner;
      owner = account;
      return previous;
    },
    saved: () => choices,
    remember(next) {
      choices = next;
    },
  };
}

// Keyed by the page's document, and only ever written from effects, which run in the browser:
// a server render never holds one, so no person's choices are shared between requests.
const byDocument = new WeakMap<Document, TabChoices>();

export function documentTabChoices(): TabChoices {
  let record = byDocument.get(document);
  if (record === undefined) {
    record = newTabChoices();
    byDocument.set(document, record);
  }
  return record;
}

/** Whether the choices made by `owner` may stay with `next`: the same person, or a guest who
 * signed in (056 Demo I keeps a watch across sign-in). Never after a sign-out or an account
 * switch, and never for an owner this page cannot vouch for. */
function staysWith(owner: string | null | undefined, next: string | null): boolean {
  return owner === next || (owner === null && next !== null);
}

/**
 * ADR 015 and 056 Demo I: the choices follow one person through the tab and no further.
 * - Until the session check answers (or while it is unavailable) the tab shows the defaults:
 *   choices from before a remount wait until their owner is confirmed.
 * - The same person, or a guest who signs in, gets them back; anyone else starts on All with
 *   nothing closed, and the recent list is read again for them.
 */
export function useTabChoices(
  record: TabChoices | undefined,
  state: AnnouncementState,
  dispatch: (action: AnnouncementAction) => void,
  recover: (announceMissed?: boolean) => Promise<void>,
): void {
  const { user } = useSession();
  const accountId = user === undefined ? undefined : (user?.id ?? null);
  /** This mount has settled whose choices it shows. */
  const settled = useRef(false);

  useEffect(() => {
    if (accountId === undefined) return;
    const tab = record ?? documentTabChoices();
    const stays = staysWith(tab.claim(accountId), accountId);
    const saved = tab.saved();
    if (!settled.current) {
      settled.current = true;
      if (stays && saved !== null) dispatch({ type: "choicesRestored", choices: saved });
      if (!stays) tab.remember(null);
      return;
    }
    if (stays) return;
    tab.remember(null);
    dispatch({ type: "accountChanged" });
    void recover(false);
  }, [accountId, record, dispatch, recover]);

  const { mode, closed, watch } = state;
  useEffect(() => {
    if (settled.current) (record ?? documentTabChoices()).remember({ mode, closed, watch });
  }, [record, mode, closed, watch]);
}
