"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { forgetReturn, leaveReturnPage } from "@/lib/return-intent";
import { useSession } from "./SessionProvider";

const AUTH_PAGE = /^\/(he|en)\/sign-(in|up)$/;
const LOCALE_PREFIX = /^\/(he|en)(?=\/|$)/;

/** 056 Demo B, AUTH-3: a guest who leaves the sign-in pages without signing in (Back, or any
 * other link) has abandoned the kept action, so it is dropped. A reload keeps it. A
 * redemption still on its way is dropped when the tab leaves the page it returns to. */
export function ReturnGuard() {
  const pathname = usePathname();
  const { user } = useSession();
  const previous = useRef<string | null>(null);

  useEffect(() => {
    const leftAuthPages = previous.current !== null && AUTH_PAGE.test(previous.current) && !AUTH_PAGE.test(pathname);
    if (leftAuthPages && user === null) forgetReturn();
    leaveReturnPage(pathname.replace(LOCALE_PREFIX, "") || "/");
    previous.current = pathname;
  }, [pathname, user]);

  return null;
}
