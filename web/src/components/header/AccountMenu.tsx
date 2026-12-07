"use client";

import { ChevronDown, UserRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { forgetSellForm } from "@/components/sell/saved-sell-form";
import { useSession } from "@/components/session/SessionProvider";
import { BIDI_TAGS, Foreign } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { signOut } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { UserOut } from "@/lib/api/types";

const AUTH_PAGES = new Set(["/sign-in", "/sign-up"]);

/** Signed in: a button with the display name that opens the user's own pages (W-4, W-6) and
 * sign out. */
function SignedInMenu({ user }: { user: UserOut }) {
  const t = useTranslations("header");
  const { setUser } = useSession();
  const router = useRouter();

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
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="gap-1 px-2 py-0">
          <UserRound size={18} strokeWidth={1.5} aria-hidden="true" />
          {/* On a small phone the button is its icon; the name stays its accessible name. */}
          <span className="max-w-[140px] truncate max-xs:sr-only">
            <Foreign>{user.display_name}</Foreign>
          </span>
          <ChevronDown size={16} strokeWidth={1.5} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="flex flex-col gap-2 p-4">
        <DropdownMenuLabel className="type-body-sm">
          {t.rich("signed_in_as", { name: user.display_name, ...BIDI_TAGS })}
        </DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <Link href="/me/listings">{t("my_listings")}</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/me/bids">{t("my_bids")}</Link>
        </DropdownMenuItem>
        <DropdownMenuItem className="underline" onSelect={onSignOut}>
          {t("sign_out")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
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
    return (
      <Link href={{ pathname: "/sign-in", query }} className="no-underline">
        {t("sign_in")}
      </Link>
    );
  }
  return (
    <nav aria-label={t("account_label")}>
      <SignedInMenu user={user} />
    </nav>
  );
}
