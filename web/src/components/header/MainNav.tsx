"use client";

import { Menu } from "lucide-react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useDisclosure } from "@/components/disclosure/useDisclosure";
import { Link, usePathname } from "@/i18n/navigation";
import styles from "./header.module.css";

type Section = "auctions" | "sell" | "closed";

const LINKS = [
  { section: "auctions", href: "/" },
  { section: "sell", href: "/sell" },
  { section: "closed", href: { pathname: "/", query: { status: "closed" } } },
] as const;

function sectionOf(pathname: string, status: string | null): Section | null {
  if (pathname === "/") return status === "closed" ? "closed" : "auctions";
  if (pathname === "/sell") return "sell";
  return null;
}

function NavLinks({ current }: { current: Section | null }) {
  const t = useTranslations("header");
  const { open, close, toggle, containerRef, buttonRef } = useDisclosure();

  return (
    <div ref={containerRef} className={styles.mainNav}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.menuButton}
        aria-expanded={open}
        aria-controls="main-nav"
        onClick={toggle}
      >
        <Menu size={20} strokeWidth={1.5} aria-hidden="true" />
        <span className="visually-hidden">{t("menu")}</span>
      </button>
      <nav id="main-nav" aria-label={t("main_label")} className={styles.links} data-open={open}>
        {LINKS.map(({ section, href }) => (
          <Link
            key={section}
            href={href}
            aria-current={section === current ? "page" : undefined}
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
  return <NavLinks current={sectionOf(pathname, useSearchParams().get("status"))} />;
}

/** SH-1, SH-2: the three site links, the current one marked; under 700px they sit behind a
 * menu button. */
export function MainNav() {
  return (
    <Suspense fallback={<NavLinks current={null} />}>
      <NavLinksWithQuery />
    </Suspense>
  );
}
