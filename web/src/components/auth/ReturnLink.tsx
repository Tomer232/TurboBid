"use client";

import type { ComponentProps, MouseEvent, ReactNode } from "react";
import { Link, useRouter } from "@/i18n/navigation";
import type { ReturnIntentIn } from "@/lib/api/types";
import { rememberReturn } from "@/lib/return-intent";

interface ReturnLinkProps extends Omit<ComponentProps<typeof Link>, "href" | "onClick" | "children"> {
  /** The action to bring back after sign-in, or `null` to sign in without one. */
  intent: ReturnIntentIn | null;
  /** Where the sign-in page goes afterwards when no action waits. */
  next: string;
  children: ReactNode;
}

/** 056 Demo B, AUTH-2: a link to the sign-in page that first keeps the chosen action on the
 * server, so signing in by email (or Google on that page) brings it back for review. The
 * address carries only the page to return to, never the action's details. */
export function ReturnLink({ intent, next, children, ...linkProps }: ReturnLinkProps) {
  const router = useRouter();
  const href = { pathname: "/sign-in", query: { next } };

  async function keepThenGo(event: MouseEvent<HTMLAnchorElement>) {
    // A new tab or window is another browsing context: it gets a plain sign-in.
    if (!intent || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    await rememberReturn(intent);
    router.push(href);
  }

  return (
    <Link {...linkProps} href={href} onClick={(event) => void keepThenGo(event)}>
      {children}
    </Link>
  );
}
