"use client";

import { ChevronDown, UserRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { useDisclosure } from "@/components/disclosure/useDisclosure";
import { forgetSellForm } from "@/components/sell/saved-sell-form";
import { useSession } from "@/components/session/SessionProvider";
import { BIDI_TAGS, Foreign } from "@/components/text/Bidi";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { signOut } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { UserOut } from "@/lib/api/types";
import styles from "./header.module.css";

const AUTH_PAGES = new Set(["/sign-in", "/sign-up"]);

/** Signed in: a button with the display name that opens the user's own pages (W-4, W-6) and
 * sign out. */
function SignedInMenu({ user }: { user: UserOut }) {
  const t = useTranslations("header");
  const { setUser } = useSession();
  const router = useRouter();
  const { open, close, toggle, containerRef, buttonRef } = useDisclosure();

  async function onSignOut() {
    try {
      await signOut();
    } catch (error) {
      // Already signed out on the server is fine; any other failure keeps the session.
      if (problemOf(error).code !== "not_authenticated") return;
    }
    // The next person to sign in on this tab must not find this seller's plate.
    forgetSellForm();
    setUser(null);
    router.refresh();
  }

  return (
    <div ref={containerRef} className={styles.account}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.accountButton}
        aria-expanded={open}
        aria-controls="account-menu"
        onClick={toggle}
      >
        <UserRound size={18} strokeWidth={1.5} aria-hidden="true" />
        <span className={styles.accountName}>
          <Foreign>{user.display_name}</Foreign>
        </span>
        <ChevronDown size={16} strokeWidth={1.5} aria-hidden="true" />
      </button>
      <div id="account-menu" className={styles.accountPanel} hidden={!open}>
        <p className="type-body-sm">{t.rich("signed_in_as", { name: user.display_name, ...BIDI_TAGS })}</p>
        <Link href="/me/listings" onClick={close}>
          {t("my_listings")}
        </Link>
        <Link href="/me/bids" onClick={close}>
          {t("my_bids")}
        </Link>
        <button type="button" className={styles.textButton} onClick={onSignOut}>
          {t("sign_out")}
        </button>
      </div>
    </div>
  );
}

/** W-5, SH-1: "Sign in" when signed out (the sign-in page links to sign up); the account menu
 * when signed in. */
export function AccountMenu() {
  const t = useTranslations("header");
  const { user } = useSession();
  const pathname = usePathname();

  if (user === undefined) return null;
  if (user === null) {
    const query = AUTH_PAGES.has(pathname) ? undefined : { next: pathname };
    return <Link href={{ pathname: "/sign-in", query }}>{t("sign_in")}</Link>;
  }
  return (
    <nav aria-label={t("account_label")}>
      <SignedInMenu user={user} />
    </nav>
  );
}
