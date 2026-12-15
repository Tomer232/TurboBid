import { describe, expect, it, vi } from "vitest";
import type { VisibleCars } from "@/components/card/visible-cars";
import { CarReferences, keepsExploration, type CarTurn } from "./car-references";
import type { TurnView } from "./turn-views";
import { WorkspaceEvents } from "./workspace-events";

const KIA = "00000000-0000-4000-8000-000000000003";

function viewWithKia(turnId: string): TurnView {
  const visible: VisibleCars = {
    viewGeneration: 1,
    direction: "ltr",
    overflow: false,
    listingIds: [KIA],
    occurrences: [{
      listingId: KIA, name: "KIA PICANTO 2021", year: 2021, colour: "אדום", price: 60_000,
      position: 1, section: "row", bounds: { top: 0, left: 0, width: 100, height: 100 }, slide: null,
    }],
  };
  return { turnId, visible, activeResults: [], focusedListingId: null, lastResolvedId: null };
}

describe("065H: the handoff of car turns to 065I and 065J", () => {
  it("hands each turn once to the one taker of its intent", () => {
    const references = new CarReferences(new WorkspaceEvents());
    const asked: CarTurn[] = [];
    const bids: CarTurn[] = [];
    references.handle(["ask", "compare"], (turn) => asked.push(turn));
    references.handle(["bid"], (turn) => bids.push(turn));

    const decision = references.route("t1", "is the red car automatic?", viewWithKia("t1"), []);
    expect(references.deliver(decision)).toBe(true);
    expect(asked).toEqual([expect.objectContaining({ route: "ask", listingIds: [KIA], turnId: "t1" })]);
    expect(bids).toEqual([]);
  });

  it("takes nothing it has no taker for, and nothing that is not about a car", () => {
    const references = new CarReferences(new WorkspaceEvents());
    expect(references.takes("ask")).toBe(false);
    expect(references.deliver(references.route("t1", "is the red car automatic?", viewWithKia("t1"), []))).toBe(false);
    references.handle(["ask"], () => {});
    expect(references.deliver(references.route("t2", "find me a family car", viewWithKia("t2"), []))).toBe(false);
  });

  it("a replaced or released taker gets nothing more", () => {
    const references = new CarReferences(new WorkspaceEvents());
    const first: CarTurn[] = [];
    const release = references.handle(["ask"], (turn) => first.push(turn));
    references.handle(["ask"], () => {});
    release();
    references.deliver(references.route("t1", "is the red car automatic?", viewWithKia("t1"), []));
    expect(first).toEqual([]);
    expect(references.takes("ask")).toBe(true);
  });

  it.each(["buy", "sell"] as const)("a reply after %s is no longer current", (kind) => {
    const workspace = new WorkspaceEvents();
    const references = new CarReferences(workspace);
    let isCurrent = () => true;
    references.handle(["ask"], (_turn, current) => (isCurrent = current));
    references.deliver(references.route("t1", "is the red car automatic?", viewWithKia("t1"), []));
    expect(isCurrent()).toBe(true);

    workspace.emit(kind === "buy" ? { kind, viewGeneration: 2 } : { kind, words: null });
    expect(isCurrent()).toBe(false);
  });

  it("lets a follower take a typed reply before it is routed, and shows it every decision", () => {
    const references = new CarReferences(new WorkspaceEvents());
    const followed: string[] = [];
    const ended: string[] = [];
    references.follow({
      takeTypedReply: (words) => words === "88,000",
      followDecision: (decision) => followed.push(decision.route),
      end: (reason) => ended.push(reason),
    });

    expect(references.takeTypedReply("88,000", "t0")).toBe(true);
    expect(references.takeTypedReply("is it red?", "t0")).toBe(false);
    references.route("t1", "is the red car automatic?", viewWithKia("t1"), []);
    references.route("t2", "is the green car automatic?", viewWithKia("t2"), []);
    references.route("t3", "find me a family car", viewWithKia("t3"), []);
    references.dropChoice();

    expect(followed).toEqual(["ask", "clarify", "find"]);
    expect(ended).toEqual(["search", "close"]);
  });

  it("keeps the exploration on home and car pages only, in either language", () => {
    expect(["/", "/he", "/en/listings/abc", "/listings/abc"].every(keepsExploration)).toBe(true);
    expect(["/account", "/he/sell", "/listings/abc/edit"].some(keepsExploration)).toBe(false);
  });
});

describe("065H: photo colours of shown cars the buyer never opened", () => {
  const kiaFacts = (photo: string | null) => ({
    listings: [{ id: KIA, names: ["KIA", "קיה"], year: 2021, colour_he: "אדום", price: 60_000, conflicting_photo_colour: photo }],
  });

  it("reads them only when the words name a colour and would go to the shown cars", () => {
    const references = new CarReferences(new WorkspaceEvents());
    expect(references.colourEvidenceToRead("t1", "is the blue car automatic?", viewWithKia("t1"), [])).toEqual([KIA]);
    expect(references.colourEvidenceToRead("t2", "is the first car automatic?", viewWithKia("t2"), [])).toEqual([]);
    expect(references.colourEvidenceToRead("t3", "find me a blue car", viewWithKia("t3"), [])).toEqual([]);
  });

  it("asks which car is meant when the photos disagree with the registry", async () => {
    const references = new CarReferences(new WorkspaceEvents());
    const read = vi.fn(async () => kiaFacts("blue"));
    expect(await references.readColourEvidence([KIA], read)).toBe(true);
    expect(read).toHaveBeenCalledWith([KIA]);

    expect(references.colourEvidenceToRead("t1", "is the blue car automatic?", viewWithKia("t1"), [])).toEqual([]);
    const decision = references.route("t1", "is the blue car automatic?", viewWithKia("t1"), []);
    expect(decision).toMatchObject({ route: "clarify", clarification: { reason: "colour_conflict", intent: "ask" }, listingIds: [KIA] });
  });

  it("drops a car the listing service no longer shows", async () => {
    const references = new CarReferences(new WorkspaceEvents());
    await references.readColourEvidence([KIA], async () => ({ listings: [] }));
    const decision = references.route("t1", "is the red car automatic?", viewWithKia("t1"), []);
    expect(decision.route).not.toBe("ask");
    expect(decision.listingIds).not.toContain(KIA);
  });

  it("falls back to the cards' registry colours when the read fails", async () => {
    const references = new CarReferences(new WorkspaceEvents());
    expect(await references.readColourEvidence([KIA], async () => Promise.reject(new Error("offline")))).toBe(true);
    const decision = references.route("t1", "is the red car automatic?", viewWithKia("t1"), []);
    expect(decision).toMatchObject({ route: "ask", listingIds: [KIA] });
  });

  it("drops a read that returns after Buy", async () => {
    const workspace = new WorkspaceEvents();
    const references = new CarReferences(workspace);
    let answer: (facts: ReturnType<typeof kiaFacts>) => void = () => {};
    const reading = references.readColourEvidence([KIA], () => new Promise((resolve) => (answer = resolve)));
    workspace.emit({ kind: "buy", viewGeneration: 2 });
    answer(kiaFacts("blue"));
    expect(await reading).toBe(false);
    expect(references.colourEvidenceToRead("t1", "is the blue car automatic?", viewWithKia("t1"), [])).toEqual([KIA]);
  });
});
