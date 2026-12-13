"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { getCurrentSession } from "@/lib/api/listing-browser";
import type { UserOut } from "@/lib/api/types";
import { forgetReturn } from "@/lib/return-intent";

export interface Session {
  /** `undefined` until the session check answers, `null` for a guest. */
  user: UserOut | null | undefined;
  /** The session check failed: the service is unreachable, not a guest (ADR 015). */
  unavailable?: boolean;
  setUser: (user: UserOut | null) => void;
}

export const SessionContext = createContext<Session>({ user: undefined, unavailable: false, setUser: () => {} });

interface SessionSnapshot {
  user: Session["user"];
  unavailable: boolean;
}

const UNKNOWN: SessionSnapshot = { user: undefined, unavailable: false };

// A route transition can replay an older React state update. Keep one snapshot per
// provider so React rechecks the session before committing a protected destination.
function createSessionStore() {
  let snapshot = UNKNOWN;
  const listeners = new Set<() => void>();
  function publish(next: SessionSnapshot) {
    snapshot = next;
    listeners.forEach((notify) => notify());
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setUser(next: UserOut | null) {
      // 056 Demo B: a kept action never outlives the person who chose it.
      if (snapshot.user && snapshot.user.id !== next?.id) forgetReturn();
      publish({ user: next, unavailable: false });
    },
    markUnavailable() {
      publish({ user: undefined, unavailable: true });
    },
  };
}

/** Who is signed in, asked once per page load with ADR 015's session check, which answers a
 * guest with `null` instead of a 401. The cookies themselves are never read here (UI-4). */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createSessionStore);
  const { user, unavailable } = useSyncExternalStore(store.subscribe, store.getSnapshot, () => UNKNOWN);

  useEffect(() => {
    // A sign-in or sign-out while this request is in flight takes precedence.
    void getCurrentSession().then(
      (session) => {
        if (store.getSnapshot().user === undefined) store.setUser(session.user);
      },
      () => {
        if (store.getSnapshot().user === undefined) store.markUnavailable();
      },
    );
  }, [store]);

  return (
    <SessionContext.Provider value={{ user, unavailable, setUser: store.setUser }}>{children}</SessionContext.Provider>
  );
}

export function useSession(): Session {
  return useContext(SessionContext);
}
