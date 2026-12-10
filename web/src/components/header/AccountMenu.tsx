"use client";

import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { useSession } from "@/components/session/SessionProvider";
import { Link, usePathname } from "@/i18n/navigation";

const AUTH_PAGES = new Set(["/sign-in", "/sign-up"]);

// Spec 023 NF "Size": the menu's Radix code loads only for a signed-in visitor, so a
// signed-out page does not carry it.
const SignedInMenu = dynamic(() => import("./SignedInMenu").then((module) => module.SignedInMenu));

/** W-5, SH-1: "Sign in" when signed out (the sign-in page links to sign up); the account menu
 * when signed in. */
export function AccountMenu() {
  const t = useTranslations("header");
  const { user } = useSession();
  const pathname = usePathname();

  if (user === undefined) return null;
  if (user === null) {
    const query = AUTH_PAGES.has(pathname) ? undefined : { next: pathname };
    return (
      <Link
        href={{ pathname: "/sign-in", query }}
        className="inline-flex min-h-10.5 items-center rounded-sm bg-ink px-4 font-semibold whitespace-nowrap text-surface-0 no-underline hover:bg-ink-soft hover:text-surface-0"
      >
        {t("sign_in")}
      </Link>
    );
  }
  return (
    <nav aria-label={t("account_label")} className="min-w-10.5 xs:min-w-18">
      <SignedInMenu user={user} />
    </nav>
  );
}
