import type { TurnView } from "@/components/conversation/turn-views";
import type { VisibleOccurrence } from "@/components/card/visible-cars";
import { onlyPicks, readReference, type CarReference } from "./car-words";
import {
  MOST_CHOICES,
  candidatesOf,
  isListingId,
  resolveReference,
  type Candidate,
  type ClarifyReason,
  type PublicCarFacts,
  type Resolution,
} from "./resolve-cars";

/** 065H: one routing decision per buyer turn, made in the browser from the buyer's words and
 * the view frozen when they sent them. No model call and no request: a car's question, a
 * comparison or a bid goes on only with the cars named here. */

export type Route = "find" | "ask" | "compare" | "bid" | "clarify" | "sell";
/** What the buyer wants done with a car, kept through a clarification. */
export type CarIntent = "ask" | "compare" | "bid";

export interface RoutingDecision {
  route: Route;
  /** The cars the turn is about, in view order; for `clarify`, the choices offered. */
  listingIds: readonly string[];
  /** The buyer's words, as typed; after a choice, the words of the turn that asked for it. */
  words: string;
  /** For `clarify`: why, and what goes on once the buyer chooses. */
  clarification: { reason: ClarifyReason; intent: CarIntent } | null;
  turnId: string;
  /** The exploration the decision belongs to: a reply for an older one is stale. */
  explorationId: number;
}

interface PendingChoice {
  intent: CarIntent;
  words: string;
  /** The cars offered, in the order shown, with what was known of them when offered. */
  choices: readonly Candidate[];
  /** Cars already settled for the intent: the first car of a comparison missing its second. */
  settled: readonly string[];
}

/** What earlier turns of this exploration settled. A new search, Buy, sign-out or a move to
 * another part of the site starts a new exploration and forgets all of it. */
export interface ReferenceState {
  viewGeneration: number | null;
  explorationId: number;
  /** The cars the last unambiguous turn was about: what "it" and "them" mean. */
  lastTargetIds: readonly string[];
  /** Cars resolved in this exploration, so a name still finds them after the layout changes. */
  known: ReadonlyMap<string, Candidate>;
  pending: PendingChoice | null;
  /** The car page that was open when the exploration started: no longer the subject. */
  ignoredFocusId: string | null;
}

export const INITIAL_REFERENCE_STATE: ReferenceState = Object.freeze({
  viewGeneration: null,
  explorationId: 0,
  lastTargetIds: [],
  known: new Map(),
  pending: null,
  ignoredFocusId: null,
});

/** Buy, sign-out, a fresh search or navigation elsewhere: nothing resolved so far carries on,
 * and the car page open now stops being what "it" means. */
export function startExploration(state: ReferenceState, openListingId: string | null = null): ReferenceState {
  return {
    viewGeneration: state.viewGeneration,
    explorationId: state.explorationId + 1,
    lastTargetIds: [],
    known: new Map(),
    pending: null,
    ignoredFocusId: openListingId,
  };
}

/** A reply, completion or answer for `decision` may still be shown. */
export function isCurrentReply(state: ReferenceState, decision: Pick<RoutingDecision, "explorationId">): boolean {
  return decision.explorationId === state.explorationId;
}

const SELL_EN = /\b(?:(?:want|like|wanna|need|going) to sell|sell my|selling my|(?:i'm|i am) selling)\b/iu;
const SELL_HE = /(?:רוצה|מבקש|מבקשת|צריך|צריכה) למכור|(?<![א-ת])(?:אני מוכר|אני מוכרת|למכור את (?:ה)?(?:רכב|מכונית|אוטו) שלי)/u;
// Spec 024 SA-1: a plate number alone is about the visitor's own car.
const PLATE_ALONE = /^\s*\d[\d\s-]{5,9}\d\s*$/u;

const FIND_EN = /^(?:please |can you |could you )?(?:find|search|look for|show me|(?:i'm |i am )?looking for|i (?:want|need) (?:a|an|to buy)|do you have (?:a|an|any)|any )\b/iu;
const FIND_HE = /^(?:בבקשה |אפשר )?(?:תמצא|תמצאי|מצא|לחפש|תחפש|תחפשי|חפש|תראה לי|תראי לי|הראה לי|(?:אני )?מחפש(?:ת)?|(?:אני )?רוצה (?:לקנות|רכב|מכונית)|יש לכם|יש לך (?:רכב|מכונית)|תן לי (?:רכב|מכונית)|תני לי (?:רכב|מכונית))(?![א-ת])/u;

// A bid is an act: "bid on it", "place an offer". "What's the highest bid?" or "how much does it
// cost?" asks a question and never bids.
const BID_EN = /^(?:please |go ahead and |let's )?(?:bid|offer)\b|\b(?:place|make|put|submit|enter|raise) (?:a |an |my |the )?(?:bid|offer)\b|\bi(?:'ll| will| want to| wanna| would like to|'d like to) bid\b/iu;
const BID_HE = /(?<![א-ת])(?:תציע|תציעי|תציעו|להציע|אציע|נציע|הצע|תגיש הצעה|תגישי הצעה|להגיש הצעה|תעלה את ההצעה|אני מציע|אני מציעה)(?![א-ת])/u;

// Ordinals such as "the first car" pick cars here; they do not by themselves ask for a comparison.
const COMPARE_EN = /\b(?:compare|comparison|comparing|versus|vs|difference between)\b/iu;
const COMPARE_HE = /(?<![א-ת])(?:ל?השוו|תשוו|השוואה|מול|לעומת|ההבדל בין)(?![א-ת])|(?<![א-ת])(?:ל?השוו|תשוו)[א-ת]*/u;

// A stated want or purpose can introduce a search even when the description mentions "it".
const WANTED_CUE_EN = /\b(?:wants?|needs?|looking for|for (?:a|an|my|our)|suitable for|good for)\b/iu;
const SOME_CAR_EN = /(?<!\b(?:it's|it is|this is|that is|that's|is it|is this)\s)\b(?:a|an|some)\s+(?:[\w'-]+\s+){0,4}?(?:car|cars|suv|vehicle|hatchback|sedan|minivan|jeep|crossover)\b/iu;
const WANTED_CUE_HE = /(?<![א-ת])(?:ו?(?:רוצה|רוצים|רוצות|צריך|צריכה|צריכים|מחפש|מחפשת|מחפשים|מעוניין|מעוניינת|מעוניינים|מעדיף|מעדיפה|מעדיפים|בשביל|עבור)|ש?מתאי?מ?(?:ה|ים|ות)?)(?![א-ת])/u;
const SOME_CAR_HE = /(?<![א-ת])(?<!(?:זה|זו|זאת|הוא|היא) )(?:רכב|רכבים|מכונית|מכוניות|אוטו|ג'יפ|ג׳יפ)(?![א-ת])(?!\s+(?:הזה|הזאת|הזו|זה|זו|זאת|כזה|כזאת|כזו)(?![א-ת]))/u;
// Only a question form that asks of a car: Hebrew "יש" mid-sentence ("שיש בו מקום") describes.
const ASKS_HE = /^(?:ו)?(?:האם|כמה|מה|איך|למה|מדוע|מתי|איפה|איזה|איזו|מי|יש|אין)(?![א-ת])/u;

function describesWantedCar(words: string, reference: CarReference): boolean {
  const text = words.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (text.includes("?") || QUESTION_EN.test(text) || ASKS_HE.test(text)) return false;
  // In a bare description starting with an indefinite car, "it" refers to the car
  // being described ("מכונית שקל לחנות בה"), unless the buyer picks a shown car.
  if (reference.pronoun && !reference.selects && !reference.plural && !isQuestion(text)) {
    if (text.search(SOME_CAR_HE) === 0 || text.search(SOME_CAR_EN) === 0) return true;
  }
  return (WANTED_CUE_EN.test(text) && SOME_CAR_EN.test(text)) || (WANTED_CUE_HE.test(text) && SOME_CAR_HE.test(text));
}

// A price in a shopping phrase sorts the search. A question, a pick from the visible
// set or a reference to a specific car still goes through the listing resolver.
const CAR_CATEGORY_EN = /\b(?:cars?|vehicles?|suvs?|hatchbacks?|sedans?|minivans?|jeeps?|crossovers?|hybrids?|automatics?|evs?|trucks?|vans?)\b/iu;
const CAR_CATEGORY_HE = /(?<![א-ת])ה?(?:רכב|רכבים|מכונית|מכוניות|אוטו|ג['׳]יפ|משפחתית|היברידית|חשמלית|ג['׳]יפון)(?![א-ת])/u;
const PRICE_REFINEMENT = /^(?:(?:and )?(?:now|instead|sort by|order by)\b|ו?(?:עכשיו|כעת|במקום|מיין לפי|לפי)(?![א-ת]))/iu;
const VISIBLE_SET = /\b(?:here|these|those|shown|visible|on screen)\b|(?<![א-ת])(?:כאן|פה|האלה|האלו|מאלה|מבין|בתוצאות|במסך|על המסך)(?![א-ת])/iu;

function sortsSearch(words: string, reference: CarReference): boolean {
  if (!reference.price || reference.ordinal || reference.side || reference.pronoun || reference.plural) return false;
  const text = words.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (isQuestion(text) || VISIBLE_SET.test(text)) return false;
  return PRICE_REFINEMENT.test(text) || CAR_CATEGORY_EN.test(text) || CAR_CATEGORY_HE.test(text);
}

type WordsIntent = "sell" | "find" | CarIntent;

function intentOf(words: string): WordsIntent {
  const text = words.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (PLATE_ALONE.test(text) || SELL_EN.test(text) || SELL_HE.test(text)) return "sell";
  if (FIND_EN.test(text) || FIND_HE.test(text)) return "find";
  if (BID_EN.test(text) || BID_HE.test(text)) return "bid";
  return COMPARE_EN.test(text) || COMPARE_HE.test(text) ? "compare" : "ask";
}

interface TurnInput {
  turnId: string;
  words: string;
  /** The view frozen when the turn was sent (065G). */
  view: TurnView;
  /** Facts the page already holds beyond the cards, by listing. */
  facts?: ReadonlyMap<string, PublicCarFacts>;
}

interface Routed {
  decision: RoutingDecision;
  state: ReferenceState;
}

/** Routes one sent turn and returns the state the next turn starts from. */
export function routeTurn(previous: ReferenceState, { turnId, words, view, facts }: TurnInput): Routed {
  const state = inViewOf(previous, view);
  const intent = intentOf(words);
  const decide = (route: Route, listingIds: readonly string[], clarification: RoutingDecision["clarification"] = null): RoutingDecision =>
    ({ route, listingIds, words, clarification, turnId, explorationId: state.explorationId });

  if (intent === "find" || intent === "sell") return findTurn(state, decide, view, intent);
  const reference = readReference(words);
  if (intent === "ask" && (describesWantedCar(words, reference) || sortsSearch(words, reference))) return findTurn(state, decide, view);

  const shown = candidatesOf(view.visible, facts);
  // A car the listing service reports gone is neither remembered nor what "it" means any more.
  const gone = (listingId: string) => facts?.get(listingId)?.live === false;
  const remembered = [...state.known.values()].filter((car) => !gone(car.listingId) && !shown.some((seen) => seen.listingId === car.listingId));
  const pool = [...shown, ...remembered];
  const target = currentTarget(state, view).filter((listingId) => !gone(listingId));

  if (state.pending) {
    const chosen = choiceIn(state.pending, reference, view.visible.direction);
    // A reply that only picks ("the second") keeps the question it answers; one that asks
    // something of its own ("כמה עולה הראשון?") is that new question, never the pending bid.
    if (chosen && (intent !== "ask" || onlyPicks(words))) {
      const { words: pendingWords, intent: pendingIntent, settled, choices } = state.pending;
      return carDecision(state, pendingWords, [...settled, ...chosen], intent === "ask" ? pendingIntent : intent, choices, turnId);
    }
  }

  // A statement that points at no car on screen ("רכב כחול אוטומטי", "only automatics") searches
  // or refines; so does a question with no car to be about.
  const question = isQuestion(words);
  const aboutCars = intent !== "ask" || reference.pointed || question;
  if (!aboutCars) return findTurn(state, decide, view);

  // "It" is the car already being talked about, even when the words also say what it has,
  // unless they pick a car themselves.
  const pointsAtTarget = reference.pronoun && !reference.selects && !reference.plural && target.length === 1 && intent !== "compare";
  const resolution: Resolution = pointsAtTarget
    ? { kind: "unreferenced" }
    : resolveReference(reference, {
        candidates: pool,
        occurrences: view.visible.occurrences,
        overflow: view.visible.overflow,
        wantsSeveral: intent === "compare",
      });

  const offer = (reason: ClarifyReason, ids: readonly string[], settled: readonly string[] = []) =>
    clarify(state, decide, intent, reason, carsOf(ids, pool), settled);
  if (resolution.kind === "unclear") return offer(resolution.reason, resolution.listingIds);
  if (resolution.kind === "unreferenced" && target.length === 0 && intent === "ask" && !reference.pronoun) {
    return findTurn(state, decide, view);
  }
  let listingIds = resolution.kind === "found" ? resolution.listingIds : target;
  if (intent === "compare" && listingIds.length < 2) listingIds = [...new Set([...target, ...listingIds])];
  if (listingIds.length === 0 || (intent === "compare" && listingIds.length < 2)) {
    const others = shown.filter((car) => !listingIds.includes(car.listingId));
    return offer("no_target", others.slice(0, MOST_CHOICES).map((car) => car.listingId), listingIds);
  }
  const several = listingIds.length > 1 && (intent === "bid" || (intent === "ask" && !reference.plural));
  if (several) return offer("several_match", listingIds.slice(0, MOST_CHOICES));
  return carDecision(state, words, listingIds, intent, pool, turnId);
}

function carsOf(ids: readonly string[], pool: readonly Candidate[]): Candidate[] {
  return ids.map((id) => pool.find((car) => car.listingId === id)).filter((car): car is Candidate => !!car);
}

/** A search, a refinement or a sale: a new exploration, so nothing resolved before it carries
 * on and replies from before it are stale. */
function findTurn(
  state: ReferenceState,
  decide: (route: Route, ids: readonly string[]) => RoutingDecision,
  view: TurnView,
  route: "find" | "sell" = "find",
): Routed {
  const next = startExploration(state, view.focusedListingId);
  return { decision: { ...decide(route, []), explorationId: next.explorationId }, state: next };
}

const QUESTION_EN = /\?|^(?:and |so |but )?(?:does|do|did|is|are|was|were|has|have|had|can|could|will|would|should|how|what|what's|which|when|where|why|who)\b/iu;
const QUESTION_HE = /\?|(?<![א-ת])(?:כמה|מה|האם|איך|למה|מדוע|מתי|איפה|איזה|איזו|מי|יש|אין)(?![א-ת])/u;

function isQuestion(words: string): boolean {
  return QUESTION_EN.test(words) || QUESTION_HE.test(words);
}

/** The buyer picks one of the cars a clarification offered. The choice is checked again: it
 * must be one offered, of this exploration, and still among `available`, the cars the page
 * shows as live now. */
export function chooseListing(
  state: ReferenceState,
  { turnId, listingId, available }: { turnId: string; listingId: string; available: readonly string[] },
): Routed {
  const pending = state.pending;
  if (!pending) {
    return { decision: { route: "clarify", listingIds: [], words: "", clarification: { reason: "unavailable", intent: "ask" }, turnId, explorationId: state.explorationId }, state };
  }
  const stillOffered = pending.choices.filter((choice) => available.includes(choice.listingId));
  if (!isListingId(listingId) || !stillOffered.some((choice) => choice.listingId === listingId)) {
    const decision: RoutingDecision = {
      route: "clarify",
      listingIds: stillOffered.map((choice) => choice.listingId),
      words: pending.words,
      clarification: { reason: stillOffered.length > 0 ? "unavailable" : "no_match", intent: pending.intent },
      turnId,
      explorationId: state.explorationId,
    };
    return { decision, state: { ...state, pending: { ...pending, choices: stillOffered } } };
  }
  return carDecision(state, pending.words, [...pending.settled, listingId], pending.intent, pending.choices, turnId);
}

/** A new view generation (Buy) starts over; leaving the car page that was open lets it be the
 * subject again if the buyer comes back to it. */
function inViewOf(state: ReferenceState, view: TurnView): ReferenceState {
  const generation = view.visible.viewGeneration;
  const fresh = state.viewGeneration === generation ? state : { ...startExploration(state), viewGeneration: generation };
  return fresh.ignoredFocusId !== null && fresh.ignoredFocusId !== view.focusedListingId ? { ...fresh, ignoredFocusId: null } : fresh;
}

/** The cars "it" means: the last car resolved in this exploration, else the car page open. */
function currentTarget(state: ReferenceState, view: TurnView): readonly string[] {
  if (state.lastTargetIds.length > 0) return state.lastTargetIds;
  const open = view.focusedListingId;
  return open && isListingId(open) && open !== state.ignoredFocusId ? [open] : [];
}

/** A typed reply to a clarification that picks among its choices: "the first", "the red one". */
function choiceIn(pending: PendingChoice, reference: CarReference, direction: "rtl" | "ltr"): string[] | null {
  const resolution = resolveReference(reference, {
    candidates: pending.choices,
    occurrences: pending.choices.map((car, index) => asChoiceInRow(car, index, direction)),
    overflow: false,
    wantsSeveral: pending.intent === "compare",
  });
  return resolution.kind === "found" ? resolution.listingIds : null;
}

/** The choices stand in one row in the order offered, so "the first" and "the rightmost" count
 * along it in the page's reading direction. */
function asChoiceInRow(car: Candidate, index: number, direction: "rtl" | "ltr"): VisibleOccurrence {
  return {
    listingId: car.listingId,
    name: "",
    year: car.year,
    colour: null,
    price: car.price,
    position: index + 1,
    section: "search",
    bounds: { top: 0, left: direction === "rtl" ? -index : index, width: 1, height: 1 },
    slide: null,
  };
}

function clarify(
  state: ReferenceState,
  decide: (route: Route, ids: readonly string[], clarification: RoutingDecision["clarification"]) => RoutingDecision,
  intent: WordsIntent,
  reason: ClarifyReason,
  choices: readonly Candidate[],
  settled: readonly string[],
): Routed {
  const carIntent: CarIntent = intent === "bid" || intent === "compare" ? intent : "ask";
  const decision = decide("clarify", choices.map((car) => car.listingId), { reason, intent: carIntent });
  // With no car to offer there is nothing to pick, so no reply is read as a pick.
  if (choices.length === 0) return { decision, state: { ...state, pending: null } };
  return { decision, state: { ...state, pending: { intent: carIntent, words: decision.words, choices, settled } } };
}

function carDecision(
  state: ReferenceState,
  words: string,
  listingIds: readonly string[],
  intent: CarIntent,
  cars: readonly Candidate[],
  turnId: string,
): Routed {
  const known = new Map(state.known);
  for (const car of cars) if (listingIds.includes(car.listingId)) known.set(car.listingId, car);
  // A question is grounded in one listing at a time; several cars make a comparison.
  const route: Route = listingIds.length > 1 ? "compare" : intent;
  const decision: RoutingDecision = { route, listingIds, words, clarification: null, turnId, explorationId: state.explorationId };
  return { decision, state: { ...state, lastTargetIds: listingIds, known, pending: null } };
}
