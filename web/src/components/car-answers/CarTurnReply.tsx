"use client";

import { useLocale, useTranslations } from "next-intl";
import { GoogleButton } from "@/components/auth/GoogleButton";
import { ReturnLink } from "@/components/auth/ReturnLink";
import { indexFactSources } from "@/components/badges/ReasonSources";
import { ComparisonTable, type ComparisonRow } from "@/components/conversation/ComparisonTable";
import { ProblemText } from "@/components/errors/ProblemMessage";
import { Answer } from "@/components/questions/Answer";
import { AuctionReply } from "@/components/questions/AuctionReply";
import { NotProvided } from "@/components/questions/NotProvided";
import { QuestionProblem } from "@/components/questions/QuestionProblem";
import { useSession } from "@/components/session/SessionProvider";
import { BIDI_TAGS, Ltr } from "@/components/text/Bidi";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import type { ListingDetailOut, ListingFactOut } from "@/lib/api/types";
import { buyerListingTitle } from "@/lib/buyer-listing";
import { comparedCarOf, type AskOutcome, type CarAnswer, type CarComparison, type ShownCarTurn } from "@/lib/conversation";
import { canRetry, useShownCarReply } from "./useShownCarAnswers";

function useCarTitle(): (listing: ListingDetailOut) => string {
  const t = useTranslations("listing");
  const locale = useLocale() as Locale;
  return (listing) => buyerListingTitle(listing, locale) ?? t("car_heading");
}

/** The car the answer is about, so the buyer can tell it from the cars around it (Q-14). */
function CarIdentity({ listing }: { listing: ListingDetailOut }) {
  const t = useTranslations("conversation");
  const title = useCarTitle()(listing);
  return (
    <p className="type-label text-ink-muted" data-testid="answer-car" data-listing-id={listing.id}>
      {t.rich("asking_about", { title, ...BIDI_TAGS })}
    </p>
  );
}

function SignIn({ listingId, text }: { listingId: string; text: string }) {
  const t = useTranslations("questions");
  const locale = useLocale() as Locale;
  const { setUser } = useSession();
  // 056 Demo B: the words come back in the car's bar after sign-in, never sent on their own.
  const intent = text ? ({ action: "publish_question", locale, listing_id: listingId, text } as const) : null;
  return (
    <div className="flex flex-col gap-3">
      <p role="alert">
        <ReturnLink intent={intent} next={`/listings/${listingId}`}>
          {t("sign_in_to_ask")}
        </ReturnLink>
      </p>
      <GoogleButton onSignedIn={setUser} />
    </div>
  );
}

/** Q-1, Q-4, Q-5: the answer with its quotes and where each comes from, read in place. "Sent
 * to the seller" shows only for a question listing-service stored and forwarded. */
function AnsweredQuestion({ listing, outcome }: { listing: ListingDetailOut; outcome: Extract<AskOutcome, { kind: "answered" }> }) {
  const { question } = outcome;
  const partly = question.status === "partly_answered";
  return (
    <>
      {question.sentences.length > 0 && (
        <Answer sentences={question.sentences} factSources={indexFactSources(listing.documents, listing.facts)} answersInPart={partly} />
      )}
      {(question.status === "not_provided" || partly) && <NotProvided language={question.language} answeredInPart={partly} />}
    </>
  );
}

function Outcome({ listing, outcome }: { listing: ListingDetailOut; outcome: AskOutcome }) {
  const t = useTranslations();
  switch (outcome.kind) {
    case "answered":
      return <AnsweredQuestion listing={listing} outcome={outcome} />;
    case "auction":
      return <AuctionReply answer={outcome.answer} text={outcome.text} />;
    case "private":
      // A failed question was neither answered nor forwarded: never "sent to the seller".
      return outcome.outcome === "failed"
        ? <Alert variant="destructive" className="type-body-sm block" role="alert">{t("questions.failed")}</Alert>
        : <p>{t("questions.declined")}</p>;
    case "refused":
      return <QuestionProblem problem={outcome.problem} />;
    case "sign_in":
      return <SignIn listingId={listing.id} text={outcome.text} />;
    case "text":
      return <p role="alert">{t.has(`field_errors.${outcome.problemKey}`) ? t(`field_errors.${outcome.problemKey}`) : t("field_errors.invalid")}</p>;
    case "clarify_feature":
      return <p role="alert">{t("questions.clarify_feature")}</p>;
    case "closed":
      return <p>{t("conversation.cannot_ask")} <Link href="/">{t("conversation.browse_live")}</Link></p>;
    case "own":
      return <p>{t("conversation.cannot_ask")} <Link href={`/sell/${listing.id}`}>{t("conversation.manage_listing")}</Link></p>;
  }
}

function AskReply({ answer }: { answer: CarAnswer }) {
  if (answer.listing === null) {
    return (
      <Alert variant="destructive" className="type-body-sm block">
        <ProblemText problem={answer.problem} />
      </Alert>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <CarIdentity listing={answer.listing} />
      <Outcome listing={answer.listing} outcome={answer.outcome} />
    </div>
  );
}

function factNamed(facts: ListingFactOut[], name: string): ListingFactOut | undefined {
  return facts.find((fact) => fact.name === name);
}

/** 065I: what buyers ask about most that the usual rows leave out. Seats come only from the
 * registry's seat count, never from the vehicle class. Automatic headlights and automatic high
 * beams are separate systems, each from the model's spec sheet, so each row says so. */
function useEquipmentRows(listings: ListingDetailOut[]): ComparisonRow[] {
  const t = useTranslations();
  const factsOf = new Map(listings.map((listing) => [listing.id, listing.facts]));
  const yesOrNo = (fact: ListingFactOut | undefined) =>
    typeof fact?.value === "boolean" && t(fact.value ? "fact_values.yes" : "fact_values.no");
  return [
    {
      label: t("fact_names.seats"),
      value: (car) => {
        const seats = factNamed(factsOf.get(car.listingId) ?? [], "seats")?.value;
        return typeof seats === "number" && <Ltr>{seats}</Ltr>;
      },
    },
    ...["automatic_headlights", "automatic_high_beams"].map((system) => ({
      label: t(`fact_names.safety.${system}`),
      scope: t("questions.about_model"),
      value: (car: { listingId: string }) => yesOrNo(factNamed(factsOf.get(car.listingId) ?? [], `safety.${system}`)),
    })),
  ];
}

/** Q-13, DJ-7: the cars named, in the order named, from their public listings only. */
function ComparisonReply({ comparison }: { comparison: CarComparison }) {
  const t = useTranslations("car_answers");
  const titleOf = useCarTitle();
  const extraRows = useEquipmentRows(comparison.listings);
  const cars = comparison.listings.map((listing) => comparedCarOf(listing, titleOf(listing)));
  return (
    <div className="flex flex-col gap-2">
      {cars.length >= 2 ? <ComparisonTable cars={cars} extraRows={extraRows} /> : <p>{t("too_few")}</p>}
      {comparison.unreadable > 0 && <p className="type-body-sm text-ink-muted">{t("unreadable", { count: comparison.unreadable })}</p>}
    </div>
  );
}

/** 065I: the reply under a buyer's turn about cars on screen, in the conversation itself: the
 * buyer's results stay as they are and no page opens. */
export function CarTurnReply({ turn }: { turn: ShownCarTurn }) {
  const t = useTranslations();
  const { user } = useSession();
  const reply = useShownCarReply();
  if (turn.route === "compare") {
    if (!turn.comparison) return <p role="status" className="text-ink-muted">{t("car_answers.comparing")}</p>;
    return <ComparisonReply comparison={turn.comparison} />;
  }
  if (!turn.answer) return <p role="status" className="text-ink-muted">{t("questions.asking")}</p>;
  // Inline sign-in leaves this guest turn in place. Only a fresh click may publish it.
  if (user && turn.answer.listing && turn.answer.outcome.kind === "sign_in") {
    return (
      <div className="flex flex-col gap-2">
        <CarIdentity listing={turn.answer.listing} />
        <Button type="button" className="min-h-11 w-fit" onClick={() => reply(turn)}>
          {t("questions.ask_submit")}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <AskReply answer={turn.answer} />
      {canRetry(turn) && (
        <Button type="button" variant="quiet" size="inline" className="min-h-11 w-fit" onClick={() => reply(turn)}>
          {t("car_answers.retry")}
        </Button>
      )}
    </div>
  );
}
