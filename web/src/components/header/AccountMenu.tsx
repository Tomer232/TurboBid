"use client";

import { useTranslations } from "next-intl";
import { useSession } from "@/components/session/SessionProvider";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { signOut } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import styles from "./header.module.css";

const AUTH_PAGES = new Set(["/sign-in", "/sign-up"]);

/** W-5: sign in and sign up links; signed in, the user's own pages (W-3, W-4, W-6), the
 * display name and sign out. */
export function AccountMenu() {
  const t = useTranslations("header");
  const { user, setUser } = useSession();
  const pathname = usePathname();
  const router = useRouter();

  if (user === undefined) return null;

  if (user === null) {
    const query = AUTH_PAGES.has(pathname) ? undefined : { next: pathname };
    return (
      <nav aria-label={t("nav_label")} className={styles.account}>
        <Link href={{ pathname: "/sign-in", query }}>{t("sign_in")}</Link>
        <Link href={{ pathname: "/sign-up", query }}>{t("sign_up")}</Link>
      </nav>
    );
  }

  async function onSignOut() {
    try {
      await signOut();
    } catch (error) {
      // Already signed out on the server is fine; any other failure keeps the session.
      if (problemOf(error).code !== "not_authenticated") return;
    }
    setUser(null);
    router.refresh();
  }

  return (
    <nav aria-label={t("nav_label")} className={styles.account}>
      <Link href="/sell">{t("sell")}</Link>
      <Link href="/me/listings">{t("my_listings")}</Link>
      <Link href="/me/bids">{t("my_bids")}</Link>
      <span>{t.rich("signed_in_as", { name: user.display_name, ...BIDI_TAGS })}</span>
      <button type="button" className={styles.textButton} onClick={onSignOut}>
        {t("sign_out")}
      </button>
    </nav>
  );
}
