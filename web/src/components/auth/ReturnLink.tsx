"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Link, useRouter } from "@/i18n/navigation";
import type { ReturnIntentIn } from "@/lib/api/types";
import { cancelReturnSave, rememberReturn, type ReturnOrigin } from "@/lib/return-intent";

interface ReturnLinkProps extends Omit<ComponentProps<typeof Link>, "href" | "onClick" | "children"> {
  /** The action to bring back after sign-in, or `null` to sign in without one. */
  intent: ReturnIntentIn | null;
  /** Where the sign-in page goes afterwards when no action waits. */
  next: string;
  /** Who takes the action back: the page's own controls unless the conversation kept it. */
  origin?: ReturnOrigin;
  children: ReactNode;
}

type Saving = "idle" | "saving" | "failed";

/** 056 Demo B, AUTH-2: a link to the sign-in page that first keeps the chosen action on the
 * server, so signing in by email (or Google on that page) brings it back for review. The
 * address carries only the page to return to, never the action's details. If the action cannot
 * be kept (a refusal, or no answer in ten seconds) the page stays, with the draft as it was,
 * and offers to try again or to sign in without it. */
export function ReturnLink({ intent, next, origin = "page", children, ...linkProps }: ReturnLinkProps) {
  const t = useTranslations("auth");
  const router = useRouter();
  const href = { pathname: "/sign-in", query: { next } };
  const [saving, setSaving] = useState<Saving>("idle");
  const saveInFlight = useRef(false);

  useEffect(
    () => () => {
      // The guest left before the save answered: its late answer keeps nothing.
      if (saveInFlight.current) cancelReturnSave();
    },
    [],
  );

  async function keepThenGo(chosen: ReturnIntentIn) {
    setSaving("saving");
    saveInFlight.current = true;
    const outcome = await rememberReturn(chosen, origin);
    saveInFlight.current = false;
    if (outcome === "superseded") return;
    if (outcome === "kept") router.push(href);
    else setSaving("failed");
  }

  function onClick(event: MouseEvent<HTMLAnchorElement>) {
    // A new tab or window is another browsing context: it gets a plain sign-in.
    if (!intent || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (saving !== "saving") void keepThenGo(intent);
  }

  return (
    <>
      <Link {...linkProps} href={href} onClick={onClick} aria-busy={saving === "saving" || undefined}>
        {children}
      </Link>
      {saving === "failed" && intent && (
        <span role="alert" className="type-body-sm flex flex-wrap items-center gap-3 text-ink" data-testid="return-save-failed">
          {t("return_save_failed")}
          <Button type="button" variant="secondary" onClick={() => void keepThenGo(intent)}>
            {t("return_save_retry")}
          </Button>
          <Link href={href}>{t("return_save_skip")}</Link>
        </span>
      )}
    </>
  );
}
