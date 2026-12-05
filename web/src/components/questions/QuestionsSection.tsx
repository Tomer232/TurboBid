"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { indexFactSources, type EvidenceDocument } from "@/components/badges/ReasonSources";
import { useSession } from "@/components/session/SessionProvider";
import { Link } from "@/i18n/navigation";
import type { ListingFactOut, ListingStatus, QuestionOut } from "@/lib/api/types";
import { AskQuestion } from "./AskQuestion";
import { QuestionItem } from "./QuestionItem";
import styles from "./questions.module.css";

interface AskBoxProps {
  listingId: string;
  listingStatus: ListingStatus;
  sellerId: string;
  onAsked: (question: QuestionOut) => void;
}

/** Q-1.a, AC-32: the question box for a signed-in buyer on a live listing; a way back here
 * for a visitor; nothing for the seller or once the auction is over. */
function AskBox({ listingId, listingStatus, sellerId, onAsked }: AskBoxProps) {
  const t = useTranslations("questions");
  const { user } = useSession();
  if (listingStatus !== "live" || user === undefined) return null;
  if (user === null) {
    return (
      <Link href={{ pathname: "/sign-in", query: { next: `/listings/${listingId}` } }} className={styles.signIn}>
        {t("sign_in_to_ask")}
      </Link>
    );
  }
  if (user.id === sellerId) return null;
  return <AskQuestion listingId={listingId} onAsked={onAsked} />;
}

interface QuestionsSectionProps {
  listingId: string;
  listingStatus: ListingStatus;
  sellerId: string;
  initialQuestions: QuestionOut[];
  documents: EvidenceDocument[];
  facts: ListingFactOut[];
}

/** Q-5.a, Q-1.a, Q-4.b: the listing's published questions, newest first, with the question
 * box at the bottom. The seller gets a reply box on each question waiting for them. */
export function QuestionsSection({
  listingId,
  listingStatus,
  sellerId,
  initialQuestions,
  documents,
  facts,
}: QuestionsSectionProps) {
  const t = useTranslations("questions");
  const { user } = useSession();
  const [questions, setQuestions] = useState(initialQuestions);
  const factSources = indexFactSources(documents, facts);
  const isSeller = user?.id === sellerId;

  function addAsked(question: QuestionOut) {
    setQuestions((current) => [question, ...current]);
  }

  function replaceReplied(replied: QuestionOut) {
    setQuestions((current) => current.map((question) => (question.id === replied.id ? replied : question)));
  }

  return (
    <section className={styles.section} aria-labelledby="questions-heading">
      <h2 id="questions-heading" className="type-h2">
        {t("heading")}
      </h2>
      {questions.length === 0 ? (
        <p className={styles.muted}>{t("empty")}</p>
      ) : (
        <ul className={styles.questions}>
          {questions.map((question) => (
            <QuestionItem
              key={question.id}
              question={question}
              factSources={factSources}
              canReply={isSeller}
              onReplied={replaceReplied}
            />
          ))}
        </ul>
      )}
      <AskBox listingId={listingId} listingStatus={listingStatus} sellerId={sellerId} onAsked={addAsked} />
    </section>
  );
}
