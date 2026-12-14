"use client";

import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useSession } from "@/components/session/SessionProvider";
import { Link, usePathname } from "@/i18n/navigation";
import { navigationQuery } from "@/lib/browse-query";

const AUTH_PAGES = new Set(["/sign-in", "/sign-up"]);

// Spec 023 NF "Size": the menu's Radix code loads only for a signed-in visitor, so a
// signed-out page does not carry it.
const SignedInMenu = dynamic(() => import("./SignedInMenu").then((module) => module.SignedInMenu));

const SIGN_IN_LINK =
  "touch-target relative inline-flex min-h-10.5 items-center rounded-sm bg-ink px-4 font-semibold whitespace-nowrap text-surface-0 no-underline hover:bg-ink-soft hover:text-surface-0";

function SignInLink({ search }: { search: string }) {
  const t = useTranslations("header");
  const pathname = usePathname();
  // Demo L F7: the way back keeps the page's list query, such as the closed-auctions view,
  // and nothing private (056 Demo B).
  const kept = navigationQuery(new URLSearchParams(search)).toString();
  const query = AUTH_PAGES.has(pathname) ? undefined : { next: kept ? `${pathname}?${kept}` : pathname };
  return (
    <Link href={{ pathname: "/sign-in", query }} className={SIGN_IN_LINK}>
      {t("sign_in")}
    </Link>
  );
}

function SignInLinkWithQuery() {
  return <SignInLink search={useSearchParams().toString()} />;
}

/** W-5, SH-1: "Sign in" when signed out (the sign-in page links to sign up); the account menu
 * when signed in. If the session check failed, "Sign in" still offers a way in. */
export function AccountMenu() {
  const t = useTranslations("header");
  const { user, unavailable } = useSession();

  if (user === undefined && !unavailable) return null;
  if (!user) {
    return (
      <Suspense fallback={<SignInLink search="" />}>
        <SignInLinkWithQuery />
      </Suspense>
    );
  }
  return (
    <nav aria-label={t("account_label")} className="min-w-10.5 xs:min-w-18 max-[374px]:min-w-10">
      <SignedInMenu user={user} />
    </nav>
  );
}
