"use client";

import { Menu } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useDisclosure } from "@/components/disclosure/useDisclosure";
import { Button } from "@/components/ui/button";
import { Link, usePathname } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { useSelling } from "./useSelling";

type Section = "auctions" | "sell" | "closed";

const LINKS = [
  { section: "auctions", href: "/" },
  { section: "sell", href: "/sell" },
  { section: "closed", href: { pathname: "/", query: { status: "closed" } } },
] as const;

// The current link stands on a 2px ink rule; the others show a hairline one on hover.
const CURRENT_LINK = "aria-[current=page]:border-ink aria-[current=page]:text-ink";

// SH-2: under 768px the links sit behind the menu button, in a panel under the header.
const OPEN_PANEL =
  "max-md:absolute max-md:inset-x-0 max-md:top-full max-md:z-2 max-md:flex-col max-md:items-stretch max-md:gap-0 max-md:border-b max-md:border-ink max-md:bg-surface-0 max-md:px-4 max-md:py-2";

// G-7: while the home page's sell chat is open, neither auction link is current.
function sectionOf(pathname: string, status: string | null, selling: boolean): Section | null {
  if (pathname === "/") {
    if (selling) return null;
    return status === "closed" ? "closed" : "auctions";
  }
  if (pathname === "/sell") return "sell";
  return null;
}

function NavLinks({ current }: { current: Section | null }) {
  const t = useTranslations("header");
  const { open, close, toggle, containerRef, buttonRef } = useDisclosure();

  return (
    <div ref={containerRef}>
      <Button
        ref={buttonRef}
        variant="outline"
        size="icon"
        className="size-10 md:hidden"
        aria-expanded={open}
        aria-controls="main-nav"
        onClick={toggle}
      >
        <Menu size={20} strokeWidth={1.5} aria-hidden="true" />
        <span className="sr-only">{t("menu")}</span>
      </Button>
      <nav
        id="main-nav"
        aria-label={t("main_label")}
        className={cn("flex items-center gap-[clamp(14px,2vw,30px)] md:max-lg:gap-2", open ? OPEN_PANEL : "max-md:hidden")}
      >
        {LINKS.map(({ section, href }) => (
          <Link
            key={section}
            href={href}
            aria-current={section === current ? "page" : undefined}
            className={cn(
              "touch-target relative border-b-2 border-transparent py-1.75 font-semibold whitespace-nowrap text-ink-soft no-underline hover:border-line hover:text-ink",
              CURRENT_LINK,
              open && "max-md:py-2.5",
            )}
            onClick={close}
          >
            {t(section)}
          </Link>
        ))}
      </nav>
    </div>
  );
}

function NavLinksWithQuery() {
  const pathname = usePathname();
  const selling = useSelling();
  return <NavLinks current={sectionOf(pathname, useSearchParams().get("status"), selling)} />;
}

/** SH-1, SH-2: the three site links, the current one marked; under 768px they sit behind a
 * menu button. */
export function MainNav() {
  return (
    <Suspense fallback={<NavLinks current={null} />}>
      <NavLinksWithQuery />
    </Suspense>
  );
}
