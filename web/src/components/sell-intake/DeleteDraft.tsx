"use client";

import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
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
import type { Problem } from "@/lib/api/types";

interface DeleteDraftProps {
  /** Deletes the draft; answers the refusal, or null once Sell is empty again. */
  onDelete: () => Promise<Problem | null>;
}

/** PD-4: Delete draft, asked again in a dialog that says it cannot be undone, as for a listing.
 * Cancel keeps the draft; a refusal is shown in the dialog. */
export function DeleteDraft({ onDelete }: DeleteDraftProps) {
  const t = useTranslations("seller_intake");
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
    const refusal = await onDelete();
    setPending(false);
    if (refusal) setProblem(refusal);
    else setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="quiet" className="type-body-sm text-flag self-start">
          <Trash2 aria-hidden className="size-4" />
          {t("delete_draft")}
        </Button>
      </DialogTrigger>
      <DialogContent aria-busy={pending}>
        <DialogHeader>
          <DialogTitle>{t("delete_draft_title")}</DialogTitle>
          <DialogDescription>{t("delete_draft_body")}</DialogDescription>
        </DialogHeader>
        {problem && <ProblemMessage problem={problem} />}
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={pending} onClick={() => changeOpen(false)}>
            {t("cancel")}
          </Button>
          <Button type="button" variant="destructive" disabled={pending} onClick={() => void confirm()}>
            {pending ? t("deleting_draft") : t("delete_draft_confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
