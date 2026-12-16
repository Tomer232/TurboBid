import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api/request";
import type { DraftFileOut, PlateLookupOut, Problem, SellDraftOut, SellDraftPatchIn, SellDraftTerms, SellTurnOut } from "@/lib/api/types";
import { NEVER_TESTED_PLATE, plateLookup, PLATES } from "../../../test/fixtures.mjs";
import { SERVER_CALLS } from "@/components/draft-preview/publication";
import { publishBlockers } from "@/components/draft-preview/preview-card";
import { forgetStoredIntake, storeIntake } from "./intake-storage";
import { SellerIntake, type IntakeEntry } from "./seller-intake";

const api = vi.hoisted(() => ({
  lookUpPlate: vi.fn(),
  sendSellTurn: vi.fn(),
  startSellDraft: vi.fn(),
  changeSellDraft: vi.fn(),
  getSellDraft: vi.fn(),
  deleteSellDraft: vi.fn(),
  writeListingText: vi.fn(),
  submitListing: vi.fn(),
  getSellerListing: vi.fn(),
}));
vi.mock("@/lib/api/listing-browser", () => api);

const files = vi.hoisted(() => ({
  inspectDraftFile: vi.fn(),
  uploadDraftFile: vi.fn(),
  deleteDraftFile: vi.fn(),
  saveGalleryOrder: vi.fn(),
}));
vi.mock("@/components/sell-uploads/draft-files-api", () => files);

const ACCOUNT = "u-1";
const DRAFT_ID = "d1000000-0000-4000-8000-000000000001";
const OTHER_PLATE = "7654321";

function draftOut(revision: number, terms: SellDraftTerms = {}): SellDraftOut {
  const car = plateLookup(PLATES.ok).car as SellDraftOut["car"];
  return {
    kind: "intake", id: DRAFT_ID, revision, car, terms, title: { he: "", en: "" },
    missing: [], next_step: "photos", saved_at: "2026-12-15T10:00:00Z",
  };
}

/** The server's draft: each accepted change adds a revision with the terms sent. */
function serverDraft(start: SellDraftTerms = {}) {
  let terms = { ...start };
  let revision = 1;
  api.startSellDraft.mockImplementation(async () => draftOut(revision, terms));
  api.getSellDraft.mockImplementation(async () => draftOut(revision, terms));
  api.changeSellDraft.mockImplementation(async (_id: string, change: SellDraftPatchIn) => {
    const { expected_revision, operation_id, ...sent } = change;
    void operation_id;
    if (expected_revision !== revision) throw new ApiError({ status: 409, code: "draft_changed", request_id: null });
    terms = { ...terms, ...sent };
    revision += 1;
    return draftOut(revision, terms);
  });
  return { terms: () => terms, bump: () => (revision += 1), revision: () => revision };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

async function settle() {
  for (let round = 0; round < 10; round += 1) await new Promise((done) => setTimeout(done, 0));
}

function topics(entries: IntakeEntry[]): string[] {
  return entries.map((entry) => (entry.kind === "ask" ? `ask:${entry.topic}` : entry.kind === "problem" ? `problem:${entry.problem.code}` : entry.kind));
}

function parsed(draft: SellTurnOut["draft"], problems: SellTurnOut["problems"] = []): SellTurnOut {
  return { draft, car: null, listing: null, missing: [], problems, ready: false };
}

/** The registry's answer with no last-test reading, so the km are the seller's to give; the B3
 * cases cover a car with one. */
function lookUpWithoutReading(plate: string): PlateLookupOut {
  const lookup = plateLookup(plate);
  if (!lookup.car || !("last_test_km" in lookup.car)) return lookup;
  return { ...lookup, car: { ...lookup.car, last_test_km: null, last_test_date: null } };
}

function signedIn(): SellerIntake {
  const intake = new SellerIntake();
  intake.setAccount(ACCOUNT);
  return intake;
}

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  api.lookUpPlate.mockImplementation(async (plate: string) => plateLookup(plate));
});

describe("065B B1: the price question comes before the registry answers", () => {
  beforeEach(() => {
    api.lookUpPlate.mockImplementation(async (plate: string) => lookUpWithoutReading(plate));
  });

  it("asks the price at once, takes an early price for that plate, then saves both terms in one change", async () => {
    serverDraft();
    const lookup = deferred<PlateLookupOut>();
    api.lookUpPlate.mockReturnValueOnce(lookup.promise);
    const intake = signedIn();

    void intake.start("אני רוצה למכור את 12-345-678");
    expect(topics(intake.state.entries)).toEqual(["seller", "ask:starting_price"]);
    await intake.submit("45,000");
    expect(intake.state.terms.starting_price).toBe(45_000);
    expect(api.startSellDraft).not.toHaveBeenCalled();

    lookup.resolve(lookUpWithoutReading(PLATES.ok));
    await settle();
    expect(api.sendSellTurn).not.toHaveBeenCalled();
    expect(api.startSellDraft).toHaveBeenCalledWith(PLATES.ok, expect.any(String));
    expect(api.changeSellDraft).toHaveBeenCalledTimes(1);
    expect(api.changeSellDraft.mock.calls[0][1]).toMatchObject({ starting_price: 45_000, duration: "7d", expected_revision: 1 });
    expect(intake.state.save).toBe("saved");
    expect(topics(intake.state.entries)).toEqual(["seller", "ask:starting_price", "seller", "value", "ask:photos", "car"]);
  });

  it("reads a plate and a price in one message with one parser call and asks no price", async () => {
    serverDraft();
    api.sendSellTurn.mockResolvedValue(parsed({ plate: PLATES.ok, starting_price: 45_000 }));
    const intake = signedIn();
    await intake.start("למכור 12-345-678 ב-45 אלף");
    await settle();
    expect(api.sendSellTurn).toHaveBeenCalledTimes(1);
    expect(api.sendSellTurn.mock.calls[0][0]).toMatchObject({ draft: { plate: PLATES.ok } });
    expect(topics(intake.state.entries)).not.toContain("ask:starting_price");
    expect(api.changeSellDraft.mock.calls[0][1]).toMatchObject({ starting_price: 45_000, duration: "7d" });
  });

  it("drops a corrected plate's late answers, and its price never reaches the new car", async () => {
    serverDraft();
    const first = deferred<PlateLookupOut>();
    api.lookUpPlate.mockReturnValueOnce(first.promise);
    const intake = signedIn();
    void intake.start(`sell ${OTHER_PLATE}`);
    await intake.submit("45000");
    await intake.submit("12-345-678");
    first.resolve(lookUpWithoutReading(OTHER_PLATE));
    await settle();

    expect(intake.state.plate).toBe(PLATES.ok);
    expect(intake.state.terms.starting_price).toBeUndefined();
    expect(api.startSellDraft).toHaveBeenCalledTimes(1);
    expect(api.startSellDraft).toHaveBeenCalledWith(PLATES.ok, expect.any(String));
    expect(api.changeSellDraft.mock.calls[0][1]).not.toHaveProperty("starting_price");
    expect(intake.state.asked).toBe("starting_price");
  });

  it.each([PLATES.vehicle_inactive, PLATES.plate_not_found])("refuses %s before any write and asks for another plate", async (plate) => {
    const intake = signedIn();
    await intake.start(plate);
    await settle();
    expect(api.startSellDraft).not.toHaveBeenCalled();
    expect(intake.state.plate).toBeNull();
    expect(topics(intake.state.entries).slice(-2)).toEqual([`problem:${plateLookup(plate).outcome}`, "ask:plate"]);
  });

  it("lets go of a car another seller has listed", async () => {
    api.startSellDraft.mockRejectedValue(new ApiError({ status: 409, code: "plate_already_listed", request_id: null }));
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await intake.submit("45000");
    await settle();
    expect(intake.state.plate).toBeNull();
    expect(intake.state.terms).toEqual({});
    expect(topics(intake.state.entries).slice(-2)).toEqual(["problem:plate_already_listed", "ask:plate"]);
  });

  it("resumes the seller's own listing for the car instead of a new draft", async () => {
    api.startSellDraft.mockResolvedValue({ kind: "listing", id: DRAFT_ID, status: "live" });
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await settle();
    expect(intake.state.destination).toEqual({ kind: "listing", id: DRAFT_ID, status: "live" });
    expect(intake.state.asked).toBeNull();
    expect(api.changeSellDraft).not.toHaveBeenCalled();
  });

  it("saves nothing before sign-in, then carries the car and its price into the draft after the return", async () => {
    const server = serverDraft();
    const visitor = new SellerIntake();
    visitor.setAccount(null);
    await visitor.start(PLATES.ok);
    await visitor.submit("45000");
    await settle();
    expect(api.startSellDraft).not.toHaveBeenCalled();
    expect(topics(visitor.state.entries)).toContain("sign_in");

    // The sign-in page loads the site again: a new tab memory, the same session storage.
    const returned = signedIn();
    await returned.start(null);
    await settle();
    expect(api.startSellDraft).toHaveBeenCalledWith(PLATES.ok, expect.any(String));
    expect(server.terms()).toMatchObject({ starting_price: 45_000, duration: "7d" });
    expect(returned.state.asked).toBeNull();
  });

  it("after a refresh resumes the saved draft with its terms, asking nothing already known", async () => {
    serverDraft({ starting_price: 45_000, duration: "24h", reserve_price: 50_000 });
    const first = signedIn();
    await first.start(PLATES.ok);
    await settle();

    const reloaded = signedIn();
    await reloaded.start(null);
    await settle();
    expect(reloaded.state.terms).toEqual({ starting_price: 45_000, duration: "24h", reserve_price: 50_000 });
    expect(topics(reloaded.state.entries)).not.toContain("ask:starting_price");
    expect(api.changeSellDraft).not.toHaveBeenCalled();
  });

  it("never resumes another account's car", async () => {
    serverDraft();
    await signedIn().start(PLATES.ok);
    await settle();
    const other = new SellerIntake();
    other.setAccount("u-2");
    await other.start(null);
    expect(api.startSellDraft).toHaveBeenCalledTimes(1);
    expect(other.state.plate).toBeNull();
  });

  it("reloads a draft changed elsewhere and sends the change again with a new operation", async () => {
    const server = serverDraft({ duration: "7d" });
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await settle();
    server.bump();
    await intake.submit("45000");
    await settle();
    const [stale, again] = api.changeSellDraft.mock.calls.map(([, change]) => change as SellDraftPatchIn);
    expect(api.getSellDraft).toHaveBeenCalledTimes(1);
    expect(again.expected_revision).toBe(stale.expected_revision + 1);
    expect(again.operation_id).not.toBe(stale.operation_id);
    expect(server.terms().starting_price).toBe(45_000);
    expect(intake.state.save).toBe("saved");
  });

  it("retries a save with no answer under the same operation ID", async () => {
    serverDraft({ duration: "7d" });
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await settle();
    api.changeSellDraft.mockRejectedValueOnce(new ApiError({ status: 0, code: "network_error", request_id: null }));
    await intake.submit("45000");
    await settle();
    expect(intake.state.save).toBe("failed");
    intake.retrySave();
    await settle();
    const [lost, retried] = api.changeSellDraft.mock.calls.map(([, change]) => change as SellDraftPatchIn);
    expect(retried).toEqual(lost);
    expect(intake.state.save).toBe("saved");
  });

  it("stops sending after the draft keeps changing elsewhere, until the seller retries", async () => {
    serverDraft({ duration: "7d" });
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await settle();
    api.changeSellDraft.mockRejectedValue(new ApiError({ status: 409, code: "draft_changed", request_id: null }));
    await intake.submit("45000");
    await settle();
    await settle();
    // The first change and one more after each of the two reloads.
    expect(api.changeSellDraft).toHaveBeenCalledTimes(3);
    expect(intake.state.save).toBe("failed");

    intake.retrySave();
    await settle();
    expect(api.changeSellDraft).toHaveBeenCalledTimes(6);
    expect(intake.state.save).toBe("failed");
  });

  it("keeps the conversation going when saving drafts is switched off", async () => {
    api.startSellDraft.mockRejectedValue(new ApiError({ status: 409, code: "draft_writes_disabled", request_id: null }));
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await settle();
    await intake.submit("45000");
    expect(intake.state.save).toBe("disabled");
    expect(intake.state.terms.starting_price).toBe(45_000);
    expect(topics(intake.state.entries)).toContain("writes_off");
    expect(api.changeSellDraft).not.toHaveBeenCalled();
  });

  it("never writes for a bare lookup", async () => {
    const intake = signedIn();
    await intake.submit(PLATES.ok);
    await settle();
    expect(api.lookUpPlate).toHaveBeenCalled();
    expect(api.startSellDraft).not.toHaveBeenCalled();
  });

  it("ends the car when another account signs in", async () => {
    serverDraft();
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await settle();
    intake.setAccount("u-2");
    expect(intake.state.plate).toBeNull();
    expect(intake.state.entries).toEqual([]);
  });
});

describe("065B B2: a number answers only the question asked", () => {
  beforeEach(() => {
    api.lookUpPlate.mockImplementation(async (plate: string) => lookUpWithoutReading(plate));
  });

  async function pricedCar(server = serverDraft()) {
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await intake.submit("45000");
    await settle();
    return Object.assign(intake, { server });
  }

  it("fills the price and nothing else", async () => {
    const intake = await pricedCar();
    expect(intake.state.terms).toEqual({ starting_price: 45_000, duration: "7d" });
    expect(intake.state.asked).toBeNull();
    expect(api.sendSellTurn).not.toHaveBeenCalled();
  });

  it("asks the kilometres once files settle without a reading", async () => {
    const intake = await pricedCar();
    intake.filesSettled(null);
    intake.filesSettled(null);
    expect(topics(intake.state.entries).filter((topic) => topic === "ask:mileage")).toHaveLength(1);
    await intake.submit("90,000");
    await settle();
    expect(intake.state.terms.mileage).toBe(90_000);
    expect(intake.state.readingSource).toBe("typed");
    expect(api.changeSellDraft).toHaveBeenLastCalledWith(DRAFT_ID, expect.objectContaining({ mileage: 90_000 }));
  });

  it("takes typed kilometres at any time, and a meter reading never replaces them", async () => {
    serverDraft();
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await intake.submit("95,000 ק״מ");
    expect(intake.state.terms.mileage).toBe(95_000);
    expect(intake.state.asked).toBe("starting_price");
    await intake.submit("45000");
    intake.filesSettled(99_000);
    expect(intake.state.terms.mileage).toBe(95_000);
    expect(topics(intake.state.entries)).not.toContain("ask:mileage");
    expect(api.sendSellTurn).not.toHaveBeenCalled();
  });

  it("uses a usable meter reading and asks no kilometres", async () => {
    const intake = await pricedCar();
    intake.filesSettled(88_000);
    expect(intake.state.terms.mileage).toBe(88_000);
    expect(intake.state.readingSource).toBe("meter");
    expect(topics(intake.state.entries)).not.toContain("ask:mileage");
  });

  it("refuses a price outside the limits and asks again", async () => {
    serverDraft();
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await intake.submit("100");
    expect(intake.state.terms.starting_price).toBeUndefined();
    expect(topics(intake.state.entries).slice(-2)).toEqual(["problem:starting_price_too_low", "ask:starting_price"]);
  });

  it("saves an explicit length and reserve, which survive a reload", async () => {
    const intake = await pricedCar();
    const { server } = intake;
    api.sendSellTurn.mockResolvedValue(parsed({ plate: PLATES.ok, starting_price: 45_000, duration: "24h", reserve_price: 50_000 }));
    await intake.submit("רק 24 שעות, ומחיר מינימום 50 אלף");
    await settle();
    expect(server.terms()).toMatchObject({ duration: "24h", reserve_price: 50_000, starting_price: 45_000 });

    const reloaded = signedIn();
    await reloaded.start(null);
    await settle();
    expect(reloaded.state.terms).toEqual({ starting_price: 45_000, duration: "24h", reserve_price: 50_000 });
  });

  it("drops a parser answer that arrives after the seller left", async () => {
    const answer = deferred<SellTurnOut>();
    api.sendSellTurn.mockReturnValueOnce(answer.promise);
    const intake = await pricedCar();
    const sent = intake.submit("תוריד ל-42 אלף");
    intake.leave();
    answer.resolve(parsed({ plate: PLATES.ok, starting_price: 42_000 }));
    await sent;
    expect(intake.state.entries).toEqual([]);
    expect(api.changeSellDraft).toHaveBeenCalledTimes(1);
  });
});

describe("065B review: early guest terms and a refused price after the draft starts", () => {
  beforeEach(() => {
    api.lookUpPlate.mockImplementation(async (plate: string) => lookUpWithoutReading(plate));
  });

  function priceQuestions(intake: SellerIntake): number {
    return topics(intake.state.entries).filter((topic) => topic === "ask:starting_price").length;
  }

  it("keeps a guest's price typed before the registry answers, and brings it into the draft after sign-in", async () => {
    const server = serverDraft();
    const lookup = deferred<PlateLookupOut>();
    api.lookUpPlate.mockReturnValueOnce(lookup.promise);
    const visitor = new SellerIntake();
    visitor.setAccount(null);
    void visitor.start(PLATES.ok);
    await visitor.submit("45000");
    lookup.resolve(lookUpWithoutReading(PLATES.ok));
    await settle();
    expect(visitor.state.save).toBe("sign_in");
    expect(JSON.parse(sessionStorage.getItem("turbobid.sell.intake")!)).toEqual({
      account: null, plate: PLATES.ok, intakeId: null, terms: { starting_price: 45_000 },
    });

    const returned = signedIn();
    await returned.start(null);
    await settle();
    expect(server.terms()).toMatchObject({ starting_price: 45_000, duration: "7d" });
    expect(priceQuestions(returned)).toBe(0);
  });

  it("keeps a guest's terms with their own plate only", async () => {
    const visitor = new SellerIntake();
    visitor.setAccount(null);
    await visitor.start(OTHER_PLATE);
    await visitor.submit("45000");
    await visitor.submit(PLATES.ok);
    await settle();
    expect(JSON.parse(sessionStorage.getItem("turbobid.sell.intake")!)).toMatchObject({ plate: PLATES.ok, terms: {} });
  });

  const REFUSED_PRICE = parsed({ plate: PLATES.ok }, [{ field: "starting_price", code: "starting_price_too_low" }]);

  it("asks the price once when the parser refuses it after the draft has started", async () => {
    serverDraft();
    const answer = deferred<SellTurnOut>();
    api.sendSellTurn.mockReturnValueOnce(answer.promise);
    const intake = signedIn();
    const sent = intake.start("למכור 12-345-678 ב-100");
    await settle();
    expect(intake.state.intakeId).toBe(DRAFT_ID);
    expect(priceQuestions(intake)).toBe(0);

    answer.resolve(REFUSED_PRICE);
    await sent;
    await settle();
    expect(topics(intake.state.entries).slice(-2)).toEqual(["problem:starting_price_too_low", "ask:starting_price"]);
    expect(priceQuestions(intake)).toBe(1);
    expect(intake.state.asked).toBe("starting_price");
  });

  it("asks the price once when the parser refuses it before the draft has started", async () => {
    serverDraft();
    const lookup = deferred<PlateLookupOut>();
    api.lookUpPlate.mockReturnValueOnce(lookup.promise);
    api.sendSellTurn.mockResolvedValueOnce(REFUSED_PRICE);
    const intake = signedIn();
    await intake.start("למכור 12-345-678 ב-100");
    expect(priceQuestions(intake)).toBe(1);

    lookup.resolve(lookUpWithoutReading(PLATES.ok));
    await settle();
    expect(intake.state.intakeId).toBe(DRAFT_ID);
    expect(priceQuestions(intake)).toBe(1);
    expect(intake.state.asked).toBe("starting_price");
  });

  it("asks the price once the parser finishes without one after the draft has started", async () => {
    serverDraft();
    const answer = deferred<SellTurnOut>();
    api.sendSellTurn.mockReturnValueOnce(answer.promise);
    const intake = signedIn();
    const sent = intake.start("למכור 12-345-678 לפני 3 שנים");
    await settle();
    answer.resolve(parsed({ plate: PLATES.ok }));
    await sent;
    expect(priceQuestions(intake)).toBe(1);
  });
});

describe("065D: km from a meter photo, and file writes beside the conversation's saves", () => {
  beforeEach(() => {
    api.lookUpPlate.mockImplementation(async (plate: string) => lookUpWithoutReading(plate));
  });

  async function pricedCar() {
    const server = serverDraft();
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await intake.submit("45000");
    await settle();
    return Object.assign(intake, { server });
  }

  function mileageQuestions(intake: SellerIntake): number {
    return topics(intake.state.entries).filter((topic) => topic === "ask:mileage").length;
  }

  it("clears and saves away km whose meter was removed, then asks for them once", async () => {
    const intake = await pricedCar();
    intake.filesSettled(88_000);
    await settle();
    expect(intake.server.terms().mileage).toBe(88_000);

    intake.filesSettled(null);
    intake.filesSettled(null);
    await settle();

    expect(intake.state.terms.mileage).toBeUndefined();
    expect(intake.state.readingSource).toBeNull();
    expect(intake.server.terms().mileage).toBeNull();
    expect(mileageQuestions(intake)).toBe(1);
  });

  it("keeps typed km when a meter disagrees or is removed", async () => {
    const intake = await pricedCar();
    await intake.submit("95,000 ק״מ");
    intake.filesSettled(88_000);
    intake.filesSettled(null);
    await settle();

    expect(intake.state.terms.mileage).toBe(95_000);
    expect(intake.server.terms().mileage).toBe(95_000);
    expect(mileageQuestions(intake)).toBe(0);
  });

  it("after a reload still knows the km came from the meter, so removing it clears them", async () => {
    const intake = await pricedCar();
    intake.filesSettled(88_000);
    await settle();

    const reloaded = signedIn();
    await reloaded.start(null);
    await settle();
    expect(reloaded.state).toMatchObject({ readingSource: "meter", terms: { mileage: 88_000 } });

    reloaded.filesSettled(null);
    await settle();
    expect(reloaded.state.terms.mileage).toBeUndefined();
    expect(intake.server.terms().mileage).toBeNull();
  });

  it("sends a file write after the save on its way, at the revision that save left", async () => {
    const intake = await pricedCar();
    const gate = deferred<void>();
    const save = api.changeSellDraft.getMockImplementation()!;
    api.changeSellDraft.mockImplementationOnce(async (id: string, change: SellDraftPatchIn) => {
      await gate.promise;
      return save(id, change);
    });
    await intake.submit("50,000 ₪");
    const revisions: number[] = [];
    const written = intake.draftRevision()!.write(async (expected) => {
      revisions.push(expected);
      intake.server.bump();
      return { revision: expected + 1, value: "file" };
    });
    await settle();
    expect(revisions).toEqual([]);

    gate.resolve();
    await expect(written).resolves.toBe("file");
    const afterSave = ((await api.changeSellDraft.mock.results.at(-1)!.value) as SellDraftOut).revision;
    expect(revisions).toEqual([afterSave]);

    await intake.submit("52,000 ₪");
    await settle();
    expect(api.changeSellDraft).toHaveBeenLastCalledWith(
      DRAFT_ID,
      expect.objectContaining({ starting_price: 52_000, expected_revision: afterSave + 1 }),
    );
    expect(intake.server.terms().starting_price).toBe(52_000);
  });

  it("sends no file write that waited behind a save once the seller leaves", async () => {
    const intake = await pricedCar();
    const gate = deferred<void>();
    const save = api.changeSellDraft.getMockImplementation()!;
    api.changeSellDraft.mockImplementationOnce(async (id: string, change: SellDraftPatchIn) => {
      await gate.promise;
      return save(id, change);
    });
    await intake.submit("50,000 ₪");
    const send = vi.fn(async (expected: number) => ({ revision: expected + 1, value: "file" }));
    const written = intake.draftRevision()!.write(send);
    await settle();

    intake.leave();
    gate.resolve();

    await expect(written).rejects.toThrow("draft_writes_stopped");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("065D: the draft's one upload queue", () => {
  const PHOTO = { kind: "gallery", mileage_km: null, plate_match: "unknown", reason: null };

  function photo(name: string): File {
    return new File(["x"], name, { type: "image/jpeg" });
  }

  /** listing-service's file routes beside `serverDraft`: each upload is one revision. */
  function serverFiles(server: ReturnType<typeof serverDraft>) {
    const stored: DraftFileOut[] = [];
    files.inspectDraftFile.mockResolvedValue(PHOTO);
    files.uploadDraftFile.mockImplementation(async (_id: string, file: File, purpose: DraftFileOut["purpose"]) => {
      const out: DraftFileOut = {
        id: `id-${file.name}`, purpose, status: "stored", position: stored.length + 1, original_filename: file.name, role: "none",
      };
      stored.push(out);
      return { file: out, revision: server.bump() };
    });
    api.getSellDraft.mockImplementation(async () => ({ ...draftOut(server.revision(), server.terms()), files: stored }));
    return stored;
  }

  it("takes files only once the draft is saved, and tells the card its files, revision and whether it is busy", async () => {
    const server = serverDraft();
    serverFiles(server);
    const intake = signedIn();
    expect(intake.addFiles([photo("early.jpg")])).toBe(false);
    await intake.start(PLATES.ok);
    await intake.submit("45000");
    await settle();
    expect(intake.uploadQueue()).not.toBeNull();

    expect(intake.addFiles([photo("a.jpg"), photo("b.jpg")])).toBe(true);
    expect(intake.state.uploads?.busy).toBe(true);
    await settle();

    expect(intake.state.files.map((file) => file.id)).toEqual(["id-a.jpg", "id-b.jpg"]);
    expect(intake.state.revision).toBe(server.revision());
    expect(intake.state.uploads).toMatchObject({ busy: false, ordering: "settled" });
    expect(files.inspectDraftFile).toHaveBeenCalledTimes(2);
  });

  it("stops the queue when the seller leaves, so a late check uploads nothing", async () => {
    const server = serverDraft();
    serverFiles(server);
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await intake.submit("45000");
    await settle();
    const check = deferred<typeof PHOTO>();
    files.inspectDraftFile.mockReturnValueOnce(check.promise);
    intake.addFiles([photo("late.jpg")]);

    intake.leave();
    check.resolve(PHOTO);
    await settle();

    expect(intake.uploadQueue()).toBeNull();
    expect(intake.state.uploads).toBeNull();
    expect(files.uploadDraftFile).not.toHaveBeenCalled();
  });
});

describe("065E: card edits, the listing's copy and Publish in the conversation", () => {
  const PHOTO: DraftFileOut = { id: "f1", purpose: "gallery", status: "accepted", position: 1, original_filename: "a.jpg", role: "exterior" };
  const TEXT = { title: { he: "כותרת", en: "Title" }, description: { he: "תיאור מהעובדות", en: "A description from the facts" } };
  const KM = "95,000 ק״מ";

  /** The server's draft with one gallery photo: terms, titles and the description each change. */
  function cardServer() {
    let draft: SellDraftOut = {
      ...draftOut(1),
      title: { he: "Mazda 3 2019", en: "Mazda 3 2019" },
      title_source: { he: "automatic", en: "automatic" },
      description: null,
      files: [PHOTO],
    };
    api.startSellDraft.mockImplementation(async () => draft);
    api.getSellDraft.mockImplementation(async () => draft);
    api.changeSellDraft.mockImplementation(async (_id: string, change: SellDraftPatchIn) => {
      const { expected_revision, operation_id, title_overrides, description, ...terms } = change;
      void operation_id;
      if (expected_revision !== draft.revision) throw new ApiError({ status: 409, code: "draft_changed", request_id: null });
      const manual = Object.fromEntries(Object.keys(title_overrides ?? {}).map((language) => [language, "manual"]));
      draft = {
        ...draft,
        revision: draft.revision + 1,
        terms: { ...draft.terms, ...terms },
        title: { ...draft.title, ...title_overrides } as SellDraftOut["title"],
        title_source: { ...draft.title_source!, ...manual },
        description: description ?? draft.description,
      };
      return draft;
    });
    return () => draft;
  }

  async function cardShown() {
    const server = cardServer();
    api.writeListingText.mockResolvedValue(TEXT);
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await intake.submit("45000");
    await intake.submit(KM);
    await settle();
    api.changeSellDraft.mockClear();
    api.writeListingText.mockClear();
    return { intake, server };
  }

  it("writes the first description with the reading, in the same revision", async () => {
    const { server } = await cardShown();
    expect(server().description).toEqual(TEXT.description);
    expect(server().terms.mileage).toBe(95_000);
  });

  it("E1: a price and an emphasis go to the card, not the parser, as one patch with the rewritten copy", async () => {
    const { intake, server } = await cardShown();
    const rewritten = { ...TEXT, description: { he: "תיאור עם בטיחות", en: "With safety first" } };
    api.writeListingText.mockResolvedValue(rewritten);
    await intake.submit("תוריד ל־42,000 ותדגיש את מערכות הבטיחות");
    await settle();
    expect(api.sendSellTurn).not.toHaveBeenCalled();
    expect(api.changeSellDraft).toHaveBeenCalledTimes(1);
    expect(api.changeSellDraft.mock.calls[0][1]).toMatchObject({ starting_price: 42_000, description: rewritten.description });
    const request = api.writeListingText.mock.calls[0][0];
    expect(request.edit.current.description).toEqual(TEXT.description);
    expect(request.edit.instruction).not.toMatch(/\d/u);
    expect(intake.state.emphasis).toEqual(["safety"]);
    expect(server().terms.starting_price).toBe(42_000);
  });

  it.each(["mention the 2019 model year", "תדגיש את שנת הדגם 2019"])("E1: %s is copy, never the price", async (words) => {
    const { intake, server } = await cardShown();
    await intake.submit(words);
    await settle();
    expect(server().terms.starting_price).toBe(45000);
    expect(api.writeListingText.mock.calls[0][0].edit.instruction).toBe(words);
    expect(api.changeSellDraft.mock.calls[0][1]).not.toHaveProperty("starting_price");
  });

  it.each(["set price to 42000 and mileage to 97000", "מחיר 42000 ונסועה 97000"])("Q-17: parse both terms in %s", async (words) => {
    const { intake, server } = await cardShown();
    api.sendSellTurn.mockResolvedValueOnce(parsed({ plate: PLATES.ok, starting_price: 42000, mileage: 97000 }));
    await intake.submit(words);
    await settle();
    expect(api.sendSellTurn).toHaveBeenCalledOnce();
    expect(api.sendSellTurn.mock.calls[0][0].text).toBe(words);
    expect(server().terms).toMatchObject({ starting_price: 42000, mileage: 97000 });
    expect(api.changeSellDraft).toHaveBeenCalledOnce();
    expect(api.changeSellDraft.mock.calls[0][1]).toMatchObject({ starting_price: 42000, mileage: 97000, description: TEXT.description });
    expect(api.writeListingText.mock.calls[0][0]).not.toHaveProperty("edit");
  });

  it("keeps the price when the writer fails, with the last saved description", async () => {
    const { intake, server } = await cardShown();
    api.writeListingText.mockRejectedValue(new ApiError({ status: 502, code: "listing_text_failed", request_id: null }));
    await intake.submit("תוריד ל־42,000 ותדגיש את הבטיחות");
    await settle();
    expect(api.changeSellDraft).toHaveBeenCalledTimes(1);
    expect(api.changeSellDraft.mock.calls[0][1]).not.toHaveProperty("description");
    expect(server().description).toEqual(TEXT.description);
  });

  it("saves the seller's title in its language, and a reload shows it again", async () => {
    const { intake } = await cardShown();
    await intake.submit("כותרת: מאזדה 3 שמורה");
    await settle();
    expect(api.changeSellDraft.mock.calls[0][1]).toMatchObject({ title_overrides: { he: "מאזדה 3 שמורה" } });
    expect(api.writeListingText).not.toHaveBeenCalled();
    expect(intake.state.manualTitle).toEqual({ he: "מאזדה 3 שמורה" });

    const reloaded = signedIn();
    await reloaded.start(null);
    await settle();
    expect(reloaded.state.manualTitle).toEqual({ he: "מאזדה 3 שמורה" });
  });

  it("says why a claim stays out, and keeps it out of the writer's request", async () => {
    const { intake } = await cardShown();
    await intake.submit("תכתוב שיש לה גג נפתח ושהיא בלי תאונות");
    await settle();
    const lines = intake.state.entries.filter((entry) => entry.kind === "unsupported");
    expect(lines.map((line) => line.kind === "unsupported" && line.claim)).toEqual(["roof_window", "accident_free"]);
    expect(intake.state.save).toBe("saved");
    expect(JSON.stringify(api.writeListingText.mock.calls)).not.toMatch(/גג|תאונ/u);
    expect(api.sendSellTurn).not.toHaveBeenCalled();
  });

  it("reads back a converted draft's status on return and sends nothing", async () => {
    api.startSellDraft.mockResolvedValue({ kind: "listing", id: DRAFT_ID, status: "checking" });
    api.getSellerListing.mockResolvedValue({ status: "live", badges: [] });
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await settle();
    expect(intake.state.publishing).toEqual({ kind: "live", listingId: DRAFT_ID });
    expect(api.submitListing).not.toHaveBeenCalled();
  });

  it("forgets the car once Publish converts the draft, so Sell opens empty and starts no draft", async () => {
    const { intake } = await cardShown();
    vi.spyOn(SERVER_CALLS, "complete").mockResolvedValue({ kind: "listing", id: DRAFT_ID, status: "draft" });
    api.submitListing.mockResolvedValue({});
    api.getSellerListing.mockResolvedValue({ status: "live", badges: [] });
    await intake.publish();
    await settle();
    expect(intake.state.publishing).toEqual({ kind: "live", listingId: DRAFT_ID });
    expect(sessionStorage.getItem(STORED_INTAKE)).toBeNull();

    // The seller deletes the listing, then opens Sell again on a later visit.
    api.startSellDraft.mockClear();
    api.lookUpPlate.mockClear();
    const later = signedIn();
    await later.start(null);
    await settle();
    expect(api.lookUpPlate).not.toHaveBeenCalled();
    expect(api.startSellDraft).not.toHaveBeenCalled();
    expect(later.state.plate).toBeNull();
    expect(topics(later.state.entries)).toEqual(["ask:plate"]);

    // Sell pressed again in the same view after the car went live.
    await intake.start(null);
    await settle();
    expect(api.startSellDraft).not.toHaveBeenCalled();
    expect(intake.state.plate).toBeNull();
    expect(topics(intake.state.entries)).toEqual(["ask:plate"]);
  });
});

const STORED_INTAKE = "turbobid.sell.intake";

describe("Sell opens fresh when the stored draft is no longer open", () => {
  function storedDraft(): void {
    sessionStorage.setItem(STORED_INTAKE, JSON.stringify({ account: ACCOUNT, plate: PLATES.ok, intakeId: DRAFT_ID, terms: {} }));
  }

  it.each([
    ["converted", new ApiError({ status: 409, code: "draft_converted", request_id: null })],
    ["missing", new ApiError({ status: 404, code: "not_found", request_id: null })],
    ["another seller's", new ApiError({ status: 403, code: "forbidden", request_id: null })],
  ])("forgets a %s draft and starts none", async (_case, problem) => {
    storedDraft();
    api.getSellDraft.mockRejectedValue(problem);
    const intake = signedIn();
    await intake.start(null);
    await settle();
    expect(api.getSellDraft).toHaveBeenCalledWith(DRAFT_ID);
    expect(api.startSellDraft).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(STORED_INTAKE)).toBeNull();
    expect(intake.state.plate).toBeNull();
    expect(topics(intake.state.entries)).toEqual(["ask:plate"]);
  });

  it("forgets a draft that is a listing now and starts none", async () => {
    storedDraft();
    api.getSellDraft.mockResolvedValue({ kind: "listing", id: DRAFT_ID, status: "live" });
    const intake = signedIn();
    await intake.start(null);
    await settle();
    expect(api.startSellDraft).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(STORED_INTAKE)).toBeNull();
    expect(topics(intake.state.entries)).toEqual(["ask:plate"]);
  });

  it("keeps an unanswered draft stored for the next visit, without starting one", async () => {
    storedDraft();
    api.getSellDraft.mockRejectedValue(new ApiError({ status: 0, code: "unreachable", request_id: null }));
    const intake = signedIn();
    await intake.start(null);
    await settle();
    expect(api.startSellDraft).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(STORED_INTAKE)).not.toBeNull();
    expect(topics(intake.state.entries)).toEqual(["ask:plate"]);
  });

  it("still resumes an open draft after a reload", async () => {
    serverDraft({ starting_price: 45_000 });
    storedDraft();
    const intake = signedIn();
    await intake.start(null);
    await settle();
    expect(intake.state.plate).toBe(PLATES.ok);
    expect(intake.state.intakeId).toBe(DRAFT_ID);
    expect(intake.state.terms.starting_price).toBe(45_000);
  });

  it("forgets the stored car when the seller deletes its listing", () => {
    storedDraft();
    forgetStoredIntake("another-listing");
    expect(sessionStorage.getItem(STORED_INTAKE)).not.toBeNull();
    forgetStoredIntake(DRAFT_ID);
    expect(sessionStorage.getItem(STORED_INTAKE)).toBeNull();
  });
});

describe("PD-4: the seller deletes the open draft and Sell opens empty", () => {
  async function savedDraft(terms: SellDraftTerms = { starting_price: 45_000 }) {
    const server = serverDraft(terms);
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await settle();
    expect(intake.state.intakeId).toBe(DRAFT_ID);
    expect(intake.canDeleteDraft()).toBe(true);
    return { server, intake };
  }

  async function expectEmptySellOnReopen() {
    api.startSellDraft.mockClear();
    api.lookUpPlate.mockClear();
    api.getSellDraft.mockClear();
    const reopened = signedIn();
    await reopened.start(null);
    await settle();
    expect(api.getSellDraft).not.toHaveBeenCalled();
    expect(api.lookUpPlate).not.toHaveBeenCalled();
    expect(api.startSellDraft).not.toHaveBeenCalled();
    expect(topics(reopened.state.entries)).toEqual(["ask:plate"]);
  }

  function expectEmptySell(intake: SellerIntake) {
    expect(intake.state.plate).toBeNull();
    expect(intake.state.intakeId).toBeNull();
    expect(intake.state.terms).toEqual({});
    expect(topics(intake.state.entries)).toEqual(["ask:plate"]);
    expect(intake.canDeleteDraft()).toBe(false);
    expect(sessionStorage.getItem(STORED_INTAKE)).toBeNull();
  }

  it("deletes at the current revision on 204, forgets the car and asks for a plate, and a reopen brings nothing back", async () => {
    const { server, intake } = await savedDraft();
    api.deleteSellDraft.mockResolvedValue(undefined);
    expect(sessionStorage.getItem(STORED_INTAKE)).not.toBeNull();

    expect(await intake.deleteDraft()).toBeNull();
    expect(api.deleteSellDraft).toHaveBeenCalledExactlyOnceWith(DRAFT_ID, server.revision(), expect.stringMatching(/^[0-9a-f-]{36}$/));
    expectEmptySell(intake);
    await expectEmptySellOnReopen();
  });

  it("treats a draft already gone (404) as deleted", async () => {
    const { intake } = await savedDraft();
    api.deleteSellDraft.mockRejectedValue(new ApiError({ status: 404, code: "draft_not_found", request_id: null }));
    expect(await intake.deleteDraft()).toBeNull();
    expectEmptySell(intake);
    await expectEmptySellOnReopen();
  });

  it("reloads a draft changed elsewhere and deletes it at the new revision with the same operation ID", async () => {
    const { server, intake } = await savedDraft();
    const stale = server.revision();
    server.bump();
    api.deleteSellDraft.mockImplementation(async (_id: string, expected: number) => {
      if (expected !== server.revision()) throw new ApiError({ status: 409, code: "draft_changed", request_id: null });
    });

    expect(await intake.deleteDraft()).toBeNull();
    const [first, second] = api.deleteSellDraft.mock.calls;
    expect(first[1]).toBe(stale);
    expect(second[1]).toBe(server.revision());
    expect(second[2]).toBe(first[2]);
    expectEmptySell(intake);
  });

  it("waits for the change on its way, so the revision sent is the one it leaves", async () => {
    const { server, intake } = await savedDraft({});
    expect(intake.state.asked).toBe("starting_price");
    const answer = deferred<void>();
    const change = api.changeSellDraft.getMockImplementation()!;
    api.changeSellDraft.mockImplementationOnce(async (id: string, sent: SellDraftPatchIn) => {
      await answer.promise;
      return change(id, sent);
    });
    api.deleteSellDraft.mockResolvedValue(undefined);

    await intake.submit("50000");
    const deleting = intake.deleteDraft();
    await settle();
    expect(api.deleteSellDraft).not.toHaveBeenCalled();

    answer.resolve();
    expect(await deleting).toBeNull();
    expect(api.deleteSellDraft).toHaveBeenCalledExactlyOnceWith(DRAFT_ID, server.revision(), expect.any(String));
    expect(server.terms().starting_price).toBe(50_000);
    expectEmptySell(intake);
  });

  it("keeps the draft on screen and stored when the delete fails, and the retry reuses the operation ID", async () => {
    const { intake } = await savedDraft();
    api.deleteSellDraft.mockRejectedValueOnce(new ApiError({ status: 503, code: "unavailable", request_id: null }));

    expect(await intake.deleteDraft()).toMatchObject({ status: 503 });
    expect(intake.state.intakeId).toBe(DRAFT_ID);
    expect(intake.state.terms.starting_price).toBe(45_000);
    expect(intake.canDeleteDraft()).toBe(true);
    expect(sessionStorage.getItem(STORED_INTAKE)).not.toBeNull();

    api.deleteSellDraft.mockResolvedValueOnce(undefined);
    expect(await intake.deleteDraft()).toBeNull();
    const [failed, retried] = api.deleteSellDraft.mock.calls;
    expect(retried[2]).toBe(failed[2]);
    expectEmptySell(intake);
  });

  it("shows the listing a converted draft became and forgets the car", async () => {
    const { intake } = await savedDraft();
    const destination = { kind: "listing", id: DRAFT_ID, status: "draft" } as const;
    api.deleteSellDraft.mockRejectedValue(
      new ApiError({ status: 409, code: "draft_converted", request_id: null, destination } as Problem),
    );

    expect(await intake.deleteDraft()).toBeNull();
    expect(intake.state.destination).toEqual(destination);
    expect(intake.canDeleteDraft()).toBe(false);
    expect(sessionStorage.getItem(STORED_INTAKE)).toBeNull();
  });
});

describe("065B B3: the registry's last-test reading starts the draft's km", () => {
  const LAST_TEST = { km: 79_800, date: "2026-05-14" };

  beforeEach(() => {
    api.lookUpPlate.mockImplementation(async (plate: string) => {
      const lookup = plateLookup(plate);
      if (plate !== PLATES.ok) return lookup;
      return { ...lookup, car: { ...lookup.car, last_test_km: LAST_TEST.km, last_test_date: LAST_TEST.date } };
    });
  });

  function registryLines(intake: SellerIntake): IntakeEntry[] {
    return intake.state.entries.filter((entry) => entry.kind === "registry_mileage");
  }

  function mileageQuestions(intake: SellerIntake): number {
    return topics(intake.state.entries).filter((topic) => topic === "ask:mileage").length;
  }

  async function pricedCar() {
    const server = serverDraft();
    const intake = signedIn();
    await intake.start(PLATES.ok);
    await intake.submit("45000");
    await settle();
    return Object.assign(intake, { server });
  }

  it("B3: takes 79,800 km as the draft's km, says it once with the test date, and asks no km", async () => {
    const intake = await pricedCar();
    intake.filesSettled(null);
    intake.filesSettled(null);
    await settle();

    expect(intake.state.terms.mileage).toBe(LAST_TEST.km);
    expect(intake.state.readingSource).toBe("registry");
    expect(registryLines(intake)).toEqual([expect.objectContaining({ km: LAST_TEST.km, date: LAST_TEST.date })]);
    expect(mileageQuestions(intake)).toBe(0);
    expect(intake.server.terms().mileage).toBe(LAST_TEST.km);
    const { terms, files } = intake.state;
    expect(publishBlockers({ terms, files, filesSettled: true, unsavedWork: false })).not.toContain("mileage");
  });

  it("B3: typing 85,000 replaces it; typing 70,000 is refused with mileage_below_registry and it stays 79,800", async () => {
    const intake = await pricedCar();
    await intake.submit("70,000 ק״מ");
    await settle();
    expect(topics(intake.state.entries)).toContain("problem:mileage_below_registry");
    expect(intake.state.terms.mileage).toBe(LAST_TEST.km);
    expect(intake.server.terms().mileage).toBe(LAST_TEST.km);

    await intake.submit("85,000 ק״מ");
    await settle();
    expect(intake.state.terms.mileage).toBe(85_000);
    expect(intake.state.readingSource).toBe("typed");
    expect(intake.server.terms().mileage).toBe(85_000);
    expect(registryLines(intake)).toHaveLength(1);
  });

  it("B3: a meter reading of 90,000 replaces it, and removing that meter returns 79,800", async () => {
    const intake = await pricedCar();
    intake.filesSettled(90_000);
    await settle();
    expect(intake.state).toMatchObject({ readingSource: "meter", terms: { mileage: 90_000 } });
    expect(intake.server.terms().mileage).toBe(90_000);

    intake.filesSettled(null);
    await settle();
    expect(intake.state).toMatchObject({ readingSource: "registry", terms: { mileage: LAST_TEST.km } });
    expect(intake.server.terms().mileage).toBe(LAST_TEST.km);
    expect(registryLines(intake)).toHaveLength(1);
    expect(mileageQuestions(intake)).toBe(0);
  });

  it("B3: a resumed draft with a saved km keeps it and gets no line, even when the car answers before the draft", async () => {
    serverDraft({ starting_price: 45_000, duration: "7d", mileage: 95_000 });
    storeIntake({ account: ACCOUNT, plate: PLATES.ok, intakeId: DRAFT_ID, terms: {} });
    const saved = deferred<SellDraftOut>();
    const start = api.startSellDraft.getMockImplementation()!;
    api.startSellDraft.mockImplementationOnce(async () => {
      await saved.promise;
      return start();
    });
    const resumed = signedIn();
    await resumed.start(null);
    await settle();
    expect(resumed.state.car).not.toBeNull();
    expect(resumed.state.terms.mileage).toBeUndefined();

    saved.resolve(draftOut(1));
    await settle();
    expect(resumed.state.terms.mileage).toBe(95_000);
    expect(registryLines(resumed)).toHaveLength(0);
    expect(api.changeSellDraft).not.toHaveBeenCalled();
  });

  it("B3: a resumed draft saved without a km gets the reading", async () => {
    const server = serverDraft({ starting_price: 45_000, duration: "7d" });
    storeIntake({ account: ACCOUNT, plate: PLATES.ok, intakeId: DRAFT_ID, terms: {} });
    const resumed = signedIn();
    await resumed.start(null);
    await settle();
    expect(resumed.state.terms.mileage).toBe(LAST_TEST.km);
    expect(registryLines(resumed)).toHaveLength(1);
    expect(server.terms().mileage).toBe(LAST_TEST.km);
  });

  it("B3: a car without last_test_km is asked for its km as before", async () => {
    serverDraft();
    const intake = signedIn();
    await intake.start(NEVER_TESTED_PLATE);
    await intake.submit("45000");
    await settle();
    intake.filesSettled(null);
    await settle();
    expect(intake.state.terms.mileage).toBeUndefined();
    expect(registryLines(intake)).toHaveLength(0);
    expect(mileageQuestions(intake)).toBe(1);
  });

  it("B3: before sign-in nothing is written, and the reading goes into the draft after the return", async () => {
    const server = serverDraft();
    const visitor = new SellerIntake();
    visitor.setAccount(null);
    await visitor.start(PLATES.ok);
    await visitor.submit("45000");
    await settle();
    expect(visitor.state.terms.mileage).toBe(LAST_TEST.km);
    expect(registryLines(visitor)).toHaveLength(1);
    expect(api.startSellDraft).not.toHaveBeenCalled();
    expect(api.changeSellDraft).not.toHaveBeenCalled();

    const returned = signedIn();
    await returned.start(null);
    await settle();
    expect(server.terms().mileage).toBe(LAST_TEST.km);
    expect(registryLines(returned)).toHaveLength(0);
  });

  async function guestSignsIn(saved: SellDraftTerms) {
    const server = serverDraft(saved);
    const visitor = new SellerIntake();
    visitor.setAccount(null);
    await visitor.start(PLATES.ok);
    await settle();
    const returned = signedIn();
    await returned.start(null);
    await settle();
    const mileageSent = api.changeSellDraft.mock.calls.map(([, change]) => (change as SellDraftPatchIn).mileage).filter((km) => km !== undefined);
    return { server, returned, mileageSent };
  }

  it("B3: a guest who signs in to a draft already holding 95,000 km keeps 95,000, and no write sends 79,800", async () => {
    const { server, returned, mileageSent } = await guestSignsIn({ starting_price: 45_000, duration: "7d", mileage: 95_000 });
    expect(returned.state.terms.mileage).toBe(95_000);
    expect(returned.state.readingSource).not.toBe("registry");
    expect(server.terms().mileage).toBe(95_000);
    expect(mileageSent).not.toContain(LAST_TEST.km);
    expect(registryLines(returned)).toHaveLength(0);
  });

  it("B3: a guest who signs in to a draft holding no km gets 79,800, saved once without a second line", async () => {
    const { server, returned, mileageSent } = await guestSignsIn({ starting_price: 45_000, duration: "7d" });
    expect(returned.state).toMatchObject({ readingSource: "registry", terms: { mileage: LAST_TEST.km } });
    expect(server.terms().mileage).toBe(LAST_TEST.km);
    expect(mileageSent).toEqual([LAST_TEST.km]);
    expect(registryLines(returned)).toHaveLength(0);
  });

  it("B3: a reload keeps the km and does not repeat the line", async () => {
    const intake = await pricedCar();
    const saves = api.changeSellDraft.mock.calls.length;

    const reloaded = signedIn();
    await reloaded.start(null);
    await settle();
    expect(reloaded.state).toMatchObject({ readingSource: "registry", terms: { mileage: LAST_TEST.km } });
    expect(registryLines(reloaded)).toHaveLength(0);
    expect(api.changeSellDraft).toHaveBeenCalledTimes(saves);
    expect(intake.server.terms().mileage).toBe(LAST_TEST.km);
  });
});
