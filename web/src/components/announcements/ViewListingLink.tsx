"use client";

import { useTranslations } from "next-intl";
import { useState, type MouseEvent } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Link, useRouter } from "@/i18n/navigation";

interface ViewListingLinkProps {
  listingId: string;
  /** The accessible name, naming the car. */
  label: string;
  unsavedChanges: boolean;
  onOpen?: () => void;
}

/** NEW-2: View opens the ordinary listing page in the page's language. Navigating submits
 * nothing; when a flow on this page holds unsaved typing, the visitor chooses to stay first. */
export function ViewListingLink({ listingId, label, unsavedChanges, onOpen }: ViewListingLinkProps) {
  const t = useTranslations("announcements");
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const href = `/listings/${encodeURIComponent(listingId)}`;

  function onClick(event: MouseEvent<HTMLAnchorElement>): void {
    if (unsavedChanges) {
      event.preventDefault();
      setAsking(true);
      return;
    }
    onOpen?.();
  }

  if (asking) {
    return (
      <div role="group" aria-label={t("leave_title")} className="flex flex-col gap-2">
        <p className="type-body-sm">{t("leave_body")}</p>
        <div className="flex gap-2">
          <Button type="button" size="sm" autoFocus onClick={() => setAsking(false)}>
            {t("stay")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              onOpen?.();
              router.push(href);
            }}
          >
            {t("leave")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Link href={href} aria-label={label} className={buttonVariants({ size: "sm" })} onClick={onClick}>
      {t("view")}
    </Link>
  );
}
