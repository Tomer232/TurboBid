"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getMe } from "@/lib/api/listing-browser";
import type { UserOut } from "@/lib/api/types";

export interface Session {
  /** `undefined` until the first answer from `/users/me`, `null` when signed out. */
  user: UserOut | null | undefined;
  setUser: (user: UserOut | null) => void;
}

export const SessionContext = createContext<Session>({ user: undefined, setUser: () => {} });

/** Who is signed in, asked once per page load. The session cookie itself is never read
 * here (UI-4): `/users/me` answers 401 when there is none. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserOut | null | undefined>(undefined);

  useEffect(() => {
    getMe()
      .then(setUser)
      .catch(() => setUser(null));
  }, []);

  return <SessionContext.Provider value={{ user, setUser }}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  return useContext(SessionContext);
}
