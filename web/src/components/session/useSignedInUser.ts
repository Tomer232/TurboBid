"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "@/i18n/navigation";
import type { UserOut } from "@/lib/api/types";
import { useSession } from "./SessionProvider";

/** For pages only a signed-in user has: the user, or `undefined` while the session is not
 * known yet. A visitor is sent to sign in, and comes back here afterwards. */
export function useSignedInUser(): UserOut | undefined {
  const { user } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (user === null) router.replace({ pathname: "/sign-in", query: { next: pathname } });
  }, [user, router, pathname]);

  return user ?? undefined;
}
