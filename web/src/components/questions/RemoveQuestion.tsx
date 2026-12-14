"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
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
import { removeQuestion } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { Problem } from "@/lib/api/types";
import { QuestionProblem } from "./QuestionProblem";

interface RemoveQuestionProps {
  questionId: string;
  onRemoved: (questionId: string) => void;
  /** The question's text, which names the button with its word, so each Remove is told apart (061E). */
  questionTextId: string;
}

/** Spec 033 QM-11, QM-13: Remove, asked again in a dialog that says it cannot be undone.
 * Cancel leaves the question; a refusal is shown in the dialog. */
export function RemoveQuestion({ questionId, onRemoved, questionTextId }: RemoveQuestionProps) {
  const t = useTranslations("questions");
  const labelId = useId();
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
      await removeQuestion(questionId);
      onRemoved(questionId);
    } catch (error) {
      setProblem(problemOf(error));
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="secondary" aria-labelledby={`${labelId} ${questionTextId}`}>
          <span id={labelId}>{t("remove")}</span>
        </Button>
      </DialogTrigger>
      <DialogContent aria-busy={pending}>
        <DialogHeader>
          <DialogTitle>{t("remove_title")}</DialogTitle>
          <DialogDescription>{t("remove_body")}</DialogDescription>
        </DialogHeader>
        {problem && <QuestionProblem problem={problem} />}
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={pending} onClick={() => changeOpen(false)}>
            {t("cancel")}
          </Button>
          <Button type="button" variant="destructive" disabled={pending} onClick={() => void confirm()}>
            {pending ? t("removing") : t("remove_confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
