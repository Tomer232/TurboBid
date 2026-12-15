"use client";

import { useTranslations } from "next-intl";
import { createContext, useContext, useState, type ReactNode } from "react";
import { SkipToChatBar } from "@/components/chat/ChatBar";
import { useConversationSubject } from "@/components/conversation/ConversationProvider";
import { useSession } from "@/components/session/SessionProvider";
import type { DocumentType, QuestionOut } from "@/lib/api/types";
import type { ComparedCar } from "@/lib/conversation";
import { AskBar } from "./AskBar";
import { useSellerSuggestions } from "./useSellerSuggestions";

interface ListingQuestions {
  /** The published questions, newest first. */
  questions: QuestionOut[];
  replaceQuestion: (question: QuestionOut) => void;
  /** Spec 033 QM-11: a removed question leaves the list without a reload. */
  dropQuestion: (questionId: string) => void;
  /** Spec 033 QM-5, QM-9: only a live car's questions can be removed or replies edited. */
  live: boolean;
  /** 059D BA-4: for the listing's seller only, the document that would answer each question
   * waiting for their reply, by question id. Empty for everyone else. */
  sellerSuggestions: ReadonlyMap<string, DocumentType>;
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
  /** Spec 049 §5, §7: the car's public title and facts, for the buyer's conversation. */
  car: ComparedCar;
  children: ReactNode;
}

/** CB-1, CB-8, CP-13: the questions of a car page, shared by its Q&A list (inside `children`)
 * and the chat bar, which comes after all of the page's content in the tab order. The bar
 * shows on a live car for anyone but its seller. Spec 049 §5: the rendered car is the subject of
 * the buyer's next message from the moment the page shows. */
export function CarQuestions({ listingId, sellerId, live, initialQuestions, car, children }: CarQuestionsProps) {
  const t = useTranslations("chat");
  const { user } = useSession();
  const [questions, setQuestions] = useState(initialQuestions);
  const sellerSuggestions = useSellerSuggestions(listingId, sellerId);
  const own = user?.id === sellerId;
  const showsBar = live && !own;
  useConversationSubject({ kind: "listing", listingId, title: car.title, canAsk: showsBar, own }, car);

  // J4: a page remounted for another language may already list a question answered meanwhile.
  function addQuestion(question: QuestionOut) {
    setQuestions((current) => (current.some((listed) => listed.id === question.id) ? current : [question, ...current]));
  }

  function replaceQuestion(replied: QuestionOut) {
    setQuestions((current) => current.map((question) => (question.id === replied.id ? replied : question)));
  }

  function dropQuestion(questionId: string) {
    setQuestions((current) => current.filter((question) => question.id !== questionId));
  }

  return (
    <ListingQuestionsContext.Provider value={{ questions, replaceQuestion, dropQuestion, live, sellerSuggestions }}>
      {showsBar && <SkipToChatBar label={t("skip_to_question_bar")} />}
      {children}
      {showsBar && <AskBar key={listingId} listingId={listingId} title={car.title} onAsked={addQuestion} />}
    </ListingQuestionsContext.Provider>
  );
}
