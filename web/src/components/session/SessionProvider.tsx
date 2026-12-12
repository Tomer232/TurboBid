"use client";

import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { getMe } from "@/lib/api/listing-browser";
import type { UserOut } from "@/lib/api/types";

export interface Session {
  /** `undefined` until the first answer from `/users/me`, `null` when signed out. */
  user: UserOut | null | undefined;
  setUser: (user: UserOut | null) => void;
}

export const SessionContext = createContext<Session>({ user: undefined, setUser: () => {} });

// A route transition can replay an older React state update. Keep one snapshot per
// provider so React rechecks the session before committing a protected destination.
function createSessionStore() {
  let user: Session["user"];
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => user,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setUser(next: UserOut | null) {
      user = next;
      listeners.forEach((notify) => notify());
    },
  };
}

/** Who is signed in, asked once per page load. The session cookie itself is never read
 * here (UI-4): `/users/me` answers 401 when there is none. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [store] = useState(createSessionStore);
  const user = useSyncExternalStore(store.subscribe, store.getSnapshot, () => undefined);

  useEffect(() => {
    // A sign-in or sign-out while this request is in flight takes precedence.
    void getMe().catch(() => null).then((initial) => {
      if (store.getSnapshot() === undefined) store.setUser(initial);
    });
  }, [store]);

  return <SessionContext.Provider value={{ user, setUser: store.setUser }}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  return useContext(SessionContext);
}
