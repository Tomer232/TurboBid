"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { getCurrentSession } from "@/lib/api/listing-browser";
import type { GoogleSignInState, UserOut } from "@/lib/api/types";
import { cancelReturnSave, forgetReturn } from "@/lib/return-intent";

export interface Session {
  /** `undefined` until the session check answers, `null` for a guest. */
  user: UserOut | null | undefined;
  /** Invalidated synchronously on account change, before React replaces the old view. */
  accountSignal?: AbortSignal;
  /** The session check failed: the service is unreachable, not a guest (ADR 015). */
  unavailable?: boolean;
  /** 056 Demo B: whether Google sign-in is configured, `undefined` until the check answers. */
  googleSignIn?: GoogleSignInState;
  setUser: (user: UserOut | null) => void;
}

export const SessionContext = createContext<Session>({ user: undefined, unavailable: false, setUser: () => {} });

interface SessionSnapshot {
  user: Session["user"];
  accountSignal?: AbortSignal;
  unavailable: boolean;
  googleSignIn: GoogleSignInState | undefined;
}

const UNKNOWN: SessionSnapshot = { user: undefined, unavailable: false, googleSignIn: undefined };

// A route transition can replay an older React state update. Keep one snapshot per
// provider so React rechecks the session before committing a protected destination.
function createSessionStore() {
  let snapshot = UNKNOWN;
  let account = new AbortController();
  const listeners = new Set<() => void>();
  function publish(next: SessionSnapshot) {
    if (snapshot.user?.id !== next.user?.id) {
      account.abort();
      account = new AbortController();
    }
    snapshot = { ...next, accountSignal: account.signal };
    listeners.forEach((notify) => notify());
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setUser(next: UserOut | null) {
      // 056 Demo B: a kept action never outlives the person who chose it, and a save still
      // on its way belongs to the guest who started it.
      if (snapshot.user && snapshot.user.id !== next?.id) forgetReturn();
      else if (snapshot.user?.id !== next?.id) cancelReturnSave();
      publish({ ...snapshot, user: next, unavailable: false });
    },
    answer(user: UserOut | null, googleSignIn: GoogleSignInState) {
      // A sign-in or sign-out while the check was in flight takes precedence over its user.
      publish({ user: snapshot.user === undefined ? user : snapshot.user, unavailable: false, googleSignIn });
    },
    markUnavailable() {
      if (snapshot.user === undefined) publish({ ...snapshot, unavailable: true });
    },
  };
}

/** Who is signed in, asked once per page load with ADR 015's session check, which answers a
 * guest with `null` instead of a 401. The cookies themselves are never read here (UI-4). */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createSessionStore);
  const session = useSyncExternalStore(store.subscribe, store.getSnapshot, () => UNKNOWN);

  useEffect(() => {
    void getCurrentSession().then(
      (session) => store.answer(session.user, session.googleSignIn),
      () => store.markUnavailable(),
    );
  }, [store]);

  return (
    <SessionContext.Provider value={{ ...session, setUser: store.setUser }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): Session {
  return useContext(SessionContext);
}
