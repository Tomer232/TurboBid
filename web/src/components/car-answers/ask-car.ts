import { isShowableReply, storedQuestion, textErrorOf } from "@/components/questions/AskBar";
import { ANSWER_UNCONFIRMED, askQuestion, getListing, withDeadline } from "@/lib/api/listing-browser";
import { ApiError, problemOf, UNREACHABLE } from "@/lib/api/request";
import type { AuctionAnswer, ListingDetailOut, Problem, QuestionOut, UserOut } from "@/lib/api/types";
import type { AskOutcome, CarAnswer, CarComparison } from "@/lib/conversation";
import { pointsWithoutNaming, QUESTION_LIMITS, textProblem } from "@/lib/question-text";

export const DETAIL_TIMEOUT_MS = 8_000;

function readDetail(listingId: string): Promise<ListingDetailOut> {
  return withDeadline(DETAIL_TIMEOUT_MS, (signal) => getListing(listingId, signal), UNREACHABLE);
}

function outcomeOf(asked: QuestionOut | AuctionAnswer, text: string): AskOutcome {
  if (asked.status === "auction") return { kind: "auction", answer: asked, text };
  if (asked.status === "declined" || asked.status === "failed") return { kind: "private", outcome: asked.status };
  return { kind: "answered", question: asked };
}

function refusalOf(problem: Problem, text: string): AskOutcome {
  if (problem.code === "not_authenticated") return { kind: "sign_in", text };
  const problemKey = textErrorOf(problem);
  return problemKey ? { kind: "text", problemKey } : { kind: "refused", problem };
}

/** The local checks the car page's bar makes before it sends anything (Q-1, Q-13): a closed car,
 * the buyer's own, a guest, then the words. Null when the question may go. */
function blockedQuestion(listing: ListingDetailOut, text: string, user: UserOut | null | undefined): AskOutcome | null {
  if (listing.status !== "live") return { kind: "closed" };
  if (user && listing.seller.id === user.id) return { kind: "own" };
  if (!user) return { kind: "sign_in", text };
  const problemKey = textProblem(text, QUESTION_LIMITS);
  if (problemKey) return { kind: "text", problemKey };
  return pointsWithoutNaming(text) ? { kind: "clarify_feature" } : null;
}

/** 065I: asks the buyer's words about `listingId` alone, through the listing's own questions
 * route, after reading its current public page. The words go exactly as typed: nothing from
 * earlier turns or earlier answers is added, so each question stands on its own evidence. A
 * reply that never comes is looked up in the published list rather than asked again. */
export async function askAboutCar(
  listingId: string,
  words: string,
  user: UserOut | null | undefined,
  stillCurrent: () => boolean,
): Promise<CarAnswer> {
  let listing: ListingDetailOut;
  try {
    listing = await readDetail(listingId);
  } catch (error) {
    return { listing: null, problem: problemOf(error) };
  }
  const text = words.trim();
  const blocked = blockedQuestion(listing, text, stillCurrent() ? user : null);
  if (blocked) return { listing, outcome: blocked };

  const sentAt = performance.now();
  try {
    const asked = await askQuestion(listingId, text);
    if (!isShowableReply(asked, listingId)) throw new ApiError({ ...ANSWER_UNCONFIRMED });
    return { listing, outcome: outcomeOf(asked, text) };
  } catch (error) {
    const problem = problemOf(error);
    const unknownOutcome = problem.code === ANSWER_UNCONFIRMED.code || problem.code === "network_error";
    const stored = unknownOutcome && user ? await storedQuestion(listingId, user.id, text, sentAt) : null;
    if (stored) return { listing, outcome: outcomeOf(stored, text) };
    return { listing, outcome: refusalOf(unknownOutcome ? { ...ANSWER_UNCONFIRMED } : problem, text) };
  }
}

/** 065I: the cars of a comparison, read now from their public pages, in the order the buyer
 * named them. A car that cannot be read is left out and counted. */
export async function readComparedCars(listingIds: readonly string[]): Promise<CarComparison> {
  const read = await Promise.allSettled(listingIds.map(readDetail));
  const listings = read.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
  return { listings, unreadable: read.length - listings.length };
}
