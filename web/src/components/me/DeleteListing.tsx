"use client";

import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { forgetStoredIntake } from "@/components/sell-intake/intake-storage";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { deleteListing } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { Problem } from "@/lib/api/types";

interface DeleteListingProps {
  listingId: string;
  title: string;
  onDeleted: (listingId: string) => void;
}

/** Delete, asked again in a dialog that says it cannot be undone. Cancel keeps the listing;
 * a refusal is shown in the dialog. */
export function DeleteListing({ listingId, title, onDeleted }: DeleteListingProps) {
  const t = useTranslations("my_listings");
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  function changeOpen(next: boolean) {
    if (pending) return;
    setOpen(next);
    setProblem(null);
  }

  async function confirm() {
    setPending(true);
    setProblem(null);
    try {
      await deleteListing(listingId);
      // A listing keeps its draft's ID: the Sell view must not come back to the deleted car.
      forgetStoredIntake(listingId);
      onDeleted(listingId);
    } catch (error) {
      setProblem(problemOf(error));
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="quiet" className="type-body-sm text-flag" aria-label={t("delete_named", { title })}>
          <Trash2 aria-hidden className="size-4" />
          {t("delete")}
        </Button>
      </DialogTrigger>
      <DialogContent aria-busy={pending}>
        <DialogHeader>
          <DialogTitle>{t("delete_title")}</DialogTitle>
          <DialogDescription>{t("delete_body")}</DialogDescription>
        </DialogHeader>
        {problem && <ProblemMessage problem={problem} />}
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={pending} onClick={() => changeOpen(false)}>
            {t("cancel")}
          </Button>
          <Button type="button" variant="destructive" disabled={pending} onClick={() => void confirm()}>
            {pending ? t("deleting") : t("delete_confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
