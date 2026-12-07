"use client";

import { useTranslations } from "next-intl";
import { createContext, useContext, useState, type ReactNode } from "react";
import { SkipToChatBar } from "@/components/chat/ChatBar";
import { useSession } from "@/components/session/SessionProvider";
import type { QuestionOut } from "@/lib/api/types";
import { AskBar } from "./AskBar";

interface ListingQuestions {
  /** The published questions, newest first. */
  questions: QuestionOut[];
  replaceQuestion: (question: QuestionOut) => void;
}

const ListingQuestionsContext = createContext<ListingQuestions | null>(null);

/** The car page's questions, as the Q&A list shows them. */
export function useListingQuestions(): ListingQuestions {
  const shared = useContext(ListingQuestionsContext);
  if (shared === null) throw new Error("useListingQuestions needs a CarQuestions around it");
  return shared;
}

interface CarQuestionsProps {
  listingId: string;
  sellerId: string;
  /** CB-1: only a live car takes questions. */
  live: boolean;
  initialQuestions: QuestionOut[];
  children: ReactNode;
}

/** CB-1, CB-8, CP-13: the questions of a car page, shared by its Q&A list (inside `children`)
 * and the chat bar, which comes after all of the page's content in the tab order. The bar
 * shows on a live car for anyone but its seller. */
export function CarQuestions({ listingId, sellerId, live, initialQuestions, children }: CarQuestionsProps) {
  const t = useTranslations("chat");
  const { user } = useSession();
  const [questions, setQuestions] = useState(initialQuestions);
  const showsBar = live && user?.id !== sellerId;

  function addQuestion(question: QuestionOut) {
    setQuestions((current) => [question, ...current]);
  }

  function replaceQuestion(replied: QuestionOut) {
    setQuestions((current) => current.map((question) => (question.id === replied.id ? replied : question)));
  }

  return (
    <ListingQuestionsContext.Provider value={{ questions, replaceQuestion }}>
      {showsBar && <SkipToChatBar label={t("skip_to_question_bar")} />}
      {children}
      {showsBar && <AskBar listingId={listingId} onAsked={addQuestion} />}
    </ListingQuestionsContext.Provider>
  );
}
