import { captureVisibleCars, type VisibleCars } from "@/components/card/visible-cars";

/** 065G: what the buyer had in view when a turn was sent, for 065H to resolve references in.
 * The visible cars, the active results, the focused car and the last resolved car stay apart:
 * only the first is what showed. */
export interface TurnView {
  turnId: string;
  visible: VisibleCars;
  /** The cars of the search on screen, in its order, shown or not. */
  activeResults: readonly string[];
  /** The car whose page was open. */
  focusedListingId: string | null;
  /** The car an earlier turn of this view generation resolved to. */
  lastResolvedId: string | null;
}

/** What the page holds apart from the cars in view, as of the instant of sending. */
export interface TurnContext {
  activeResults: readonly string[];
  focusedListingId: string | null;
}

interface Sent {
  turnId: string;
  viewGeneration: number;
  direction: "rtl" | "ltr";
}

/** An array a browser test may place on `window` before the page loads to receive each recorded
 * view. Nothing in the app defines it, so outside such a test no view leaves this module. */
export const TURN_VIEW_PROBE = "turnbidTurnViewProbe";

const views = new Map<string, TurnView>();
let generation: number | null = null;
let lastResolvedId: string | null = null;
let listedResults: readonly string[] = [];

/** The cars a list of results has loaded so far, every page included, in its order: a search
 * narrowed by filters holds no IDs of its own. Empty once that list unmounts. */
export function showListedResults(listingIds: readonly string[]): void {
  listedResults = Object.freeze([...listingIds]);
}

export function currentListedResults(): readonly string[] {
  return listedResults;
}

/** Captures the view for a sent turn. Call it synchronously at submit, before the layout
 * changes. A new view generation (a new search or Buy) forgets the earlier views and the last
 * resolved car. */
export function recordTurnView({ turnId, viewGeneration, direction }: Sent, context: TurnContext): TurnView {
  if (generation !== viewGeneration) {
    views.clear();
    lastResolvedId = null;
    generation = viewGeneration;
  }
  const view = Object.freeze({
    turnId,
    visible: captureVisibleCars({ viewGeneration, direction }),
    activeResults: Object.freeze([...context.activeResults]),
    focusedListingId: context.focusedListingId,
    lastResolvedId,
  });
  views.set(turnId, view);
  const probe: unknown = Reflect.get(window, TURN_VIEW_PROBE);
  if (Array.isArray(probe)) probe.push(view);
  return view;
}

/** The view captured when `turnId` was sent, or null once Buy or a new view generation reset it. */
export function turnView(turnId: string): TurnView | null {
  return views.get(turnId) ?? null;
}

/** 065H: the car a turn of this view generation resolved to, for the pronouns of later turns. */
export function rememberResolvedListing(viewGeneration: number, listingId: string): void {
  if (viewGeneration === generation) lastResolvedId = listingId;
}

/** Buy: nothing seen or resolved before carries over. */
export function resetTurnViews(): void {
  views.clear();
  lastResolvedId = null;
  generation = null;
}
