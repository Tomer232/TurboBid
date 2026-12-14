import { describe, expect, it } from "vitest";
import { parseFeedEvent, type ListingLiveEvent } from "@/lib/live/events";
import { listingLiveEvent } from "@/lib/live/testkit";
import {
  announcementsReducer,
  INITIAL_STATE,
  passesFilter,
  nextExpiry,
  RECENT_RETENTION_MS,
  saveAnnouncements,
  STORAGE_KEY,
  takeSavedAnnouncements,
  type AnnouncementAction,
  type AnnouncementState,
  type Wanted,
} from "./announcement-state";
import { tabWatch } from "@/lib/watch/testkit";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const D = "44444444-4444-4444-8444-444444444444";
const T0 = Date.parse("2026-12-16T09:30:00Z");
// The provider's check, without a page or a watch: the mode alone decides.
const everyone: Wanted = (event, mode) => passesFilter(event, mode, null);

function live(listingId: string, overrides: Record<string, unknown> = {}): ListingLiveEvent {
  const payload = listingLiveEvent({ listing_id: listingId, cursor: `c-${listingId}`, ...overrides });
  return parseFeedEvent("listing.live", JSON.stringify(payload)) as ListingLiveEvent;
}

function run(state: AnnouncementState, ...actions: AnnouncementAction[]): AnnouncementState {
  return actions.reduce(announcementsReducer, state);
}

function publish(ids: string[], now: number, wanted = everyone): AnnouncementAction {
  return { type: "published", events: ids.map((id) => live(id)), now, serverNow: now, wanted };
}

function recover(
  ids: string[],
  now: number,
  catchUp: boolean,
  wanted = everyone,
  read: { complete?: boolean; issuedEpoch?: number; cursor?: string } = {},
): AnnouncementAction {
  return {
    type: "recovered",
    items: ids.map((id) => live(id)),
    cursor: read.cursor ?? "c-recent",
    now,
    serverNow: now,
    announce: catchUp ? "summary" : "none",
    complete: read.complete ?? false,
    issuedEpoch: read.issuedEpoch ?? Number.MAX_SAFE_INTEGER,
    wanted,
  };
}

describe("announcements: first publication only (NEW-1, H2)", () => {
  it("one banner per listing ID, however often the event repeats", () => {
    const state = run(INITIAL_STATE, publish([A], T0), publish([A], T0 + 100), recover([A], T0 + 200, true));
    expect(state.banner?.listingIds).toEqual([A]);
    expect(state.entries.map((entry) => entry.event.listing_id)).toEqual([A]);
  });

  it("a relisted car has a new ID and is announced again, once", () => {
    const first = run(INITIAL_STATE, publish([A], T0), { type: "dismissBanner" });
    const relisted = run(first, publish([B], T0 + 60_000));
    expect(relisted.banner?.listingIds).toEqual([B]);
  });

  it("H3: the first read of a new tab lists cars without any banner", () => {
    const state = run(INITIAL_STATE, recover([A, B], T0, false));
    expect(state.banner).toBeNull();
    expect(state.entries).toHaveLength(2);
    expect(state.cursor).toBe("c-recent");
  });

  it("a catch-up read summarises only the unseen cars, once", () => {
    const state = run(INITIAL_STATE, recover([A], T0, false), recover([A, B, C], T0 + 1_000, true));
    expect(state.banner).toMatchObject({ listingIds: [B, C], summary: true });
  });
});

describe("announcements: grouping (NEW-2)", () => {
  it("three publications within 5 s collapse into one banner holding all three", () => {
    const state = run(INITIAL_STATE, publish([A], T0), publish([B], T0 + 2_000), publish([C], T0 + 4_900));
    expect(state.banner).toMatchObject({ listingIds: [A, B, C], openedAt: T0, updatedAt: T0 + 4_900 });
  });

  it("a publication after the 5 s window opens a new banner", () => {
    const state = run(INITIAL_STATE, publish([A], T0), publish([B], T0 + 5_001));
    expect(state.banner?.listingIds).toEqual([B]);
    expect(state.entries).toHaveLength(2);
  });
});

describe("announcements: modes (NEW-2, ADR 015 watch)", () => {
  const audiOnly = tabWatch({ make_code: ["audi"] });

  it("Mute lists new cars but raises no banner", () => {
    const state = run({ ...INITIAL_STATE, mode: "mute" }, publish([A], T0));
    expect(state.banner).toBeNull();
    expect(state.entries).toHaveLength(1);
  });

  it("Matches only follows the watch; without one it behaves as All", () => {
    const audi = live(A);
    const mazda = live(B, { match: { ...listingLiveEvent().match, make_code: "mazda" } });
    expect(passesFilter(audi, "matches", audiOnly)).toBe(true);
    expect(passesFilter(mazda, "matches", audiOnly)).toBe(false);
    expect(passesFilter(mazda, "matches", null)).toBe(true);
    expect(passesFilter(audi, "mute", audiOnly)).toBe(false);
  });

  it("a projection version this client cannot read is never a match", () => {
    const future = live(A, { match: { version: 2 } });
    expect(passesFilter(future, "matches", audiOnly)).toBe(false);
    expect(passesFilter(future, "all", audiOnly)).toBe(true);
  });

  it("switching to Mute hides the current banner", () => {
    const state = run(INITIAL_STATE, publish([A], T0), { type: "setMode", mode: "mute" });
    expect(state.banner).toBeNull();
  });
});

describe("announcements: protected actions (NEW-2)", () => {
  it("holds arrivals and the visible banner, then restores one summary", () => {
    const state = run(
      INITIAL_STATE,
      publish([A], T0),
      { type: "hold", holding: true, now: T0 + 1_000 },
      publish([B], T0 + 2_000),
      publish([C], T0 + 3_000),
    );
    expect(state.banner).toBeNull();
    const released = run(state, { type: "hold", holding: false, now: T0 + 9_000 });
    expect(released.banner).toMatchObject({ listingIds: [A, B, C], summary: true, openedAt: T0 + 9_000 });
    expect(released.held).toEqual([]);
  });

  it("releases nothing when muted meanwhile or when nothing arrived", () => {
    const muted = run(
      INITIAL_STATE,
      { type: "hold", holding: true, now: T0 },
      publish([A], T0 + 1),
      { type: "setMode", mode: "mute" },
      { type: "hold", holding: false, now: T0 + 2 },
    );
    expect(muted.banner).toBeNull();
    const quiet = run(INITIAL_STATE, { type: "hold", holding: true, now: T0 }, { type: "hold", holding: false, now: T0 + 1 });
    expect(quiet.banner).toBeNull();
  });

  it("a silenced listing (the seller's own) leaves the banner and the held queue", () => {
    const shown = run(INITIAL_STATE, publish([A, B], T0), { type: "silence", listingId: A });
    expect(shown.banner?.listingIds).toEqual([B]);
    expect(shown.entries).toHaveLength(2);
  });
});

describe("announcements: retention (NEW-2, NEW-3)", () => {
  it("drops entries after 30 minutes or once their auction has ended", () => {
    const ending = live(B, { ends_at: "2026-12-16T09:40:00+00:00" });
    const state = run(INITIAL_STATE, publish([A], T0), {
      type: "published",
      events: [ending],
      now: T0,
      serverNow: T0,
      wanted: everyone,
    });
    const afterEnd = run(state, { type: "expire", now: T0 + 11 * 60_000, serverNow: T0 + 11 * 60_000 });
    expect(afterEnd.entries.map((entry) => entry.event.listing_id)).toEqual([A]);
    const later = run(afterEnd, { type: "expire", now: T0 + RECENT_RETENTION_MS, serverNow: T0 });
    expect(later.entries).toEqual([]);
    expect(later.banner).toBeNull();
  });

  it("an expired car is not listed again by a later recent read", () => {
    const state = run(
      INITIAL_STATE,
      publish([A], T0),
      { type: "expire", now: T0 + RECENT_RETENTION_MS, serverNow: T0 },
      recover([A], T0 + RECENT_RETENTION_MS + 1, true),
    );
    expect(state.entries).toEqual([]);
    expect(state.banner).toBeNull();
  });

  it("a closed entry stays closed across reads", () => {
    const state = run(INITIAL_STATE, publish([A], T0), { type: "closeEntry", listingId: A }, recover([A], T0 + 1, true));
    expect(state.entries).toEqual([]);
    expect(state.banner).toBeNull();
  });
});

describe("announcements: reads of the whole list (NEW-3, ADR 015 deletion)", () => {
  it("a complete read drops cars listed before it began that it no longer holds", () => {
    const listed = run(INITIAL_STATE, publish([A, B], T0));
    const state = run(listed, recover([B], T0 + 1, true, everyone, { complete: true, issuedEpoch: listed.epoch }));
    expect(state.entries.map((entry) => entry.event.listing_id)).toEqual([B]);
    expect(state.banner?.listingIds).toEqual([B]);
  });

  it("keeps a car that arrived after the read began, and the newer cursor", () => {
    const listed = run(INITIAL_STATE, publish([A], T0));
    const issuedEpoch = listed.epoch;
    const later = run(listed, { type: "published", events: [live(B)], now: T0 + 1, serverNow: T0 + 1, wanted: everyone });
    const state = run(later, recover([A], T0 + 2, true, everyone, { complete: true, issuedEpoch, cursor: "old" }));
    expect(state.entries.map((entry) => entry.event.listing_id).sort()).toEqual([A, B].sort());
    expect(state.cursor).toBe(`c-${B}`);
  });

  it("an incomplete or incremental read removes nothing", () => {
    const listed = run(INITIAL_STATE, publish([A, B], T0));
    const state = run(listed, recover([B], T0 + 1, true, everyone, { issuedEpoch: listed.epoch }));
    expect(state.entries).toHaveLength(2);
  });

  it("a car whose auction ended or that is past 30 minutes is neither listed nor announced", () => {
    const ended = live(A, { ends_at: "2026-12-16T09:29:59+00:00" });
    const old = live(B, { committed_at: "2026-12-16T08:59:00+00:00" });
    const state = run(INITIAL_STATE, { type: "published", events: [ended, old], now: T0, serverNow: T0, wanted: everyone });
    expect(state.entries).toEqual([]);
    expect(state.banner).toBeNull();
  });

  it("the next expiry is the earliest of 30 minutes after seeing and the auction's end", () => {
    const ending = live(B, { ends_at: "2026-12-16T09:40:00+00:00" });
    const state = run(INITIAL_STATE, publish([A], T0), {
      type: "published",
      events: [ending],
      now: T0,
      serverNow: T0,
      wanted: everyone,
    });
    expect(nextExpiry(state, 0)).toBe(T0 + 10 * 60_000);
    expect(nextExpiry(state, 60_000)).toBe(T0 + 9 * 60_000);
    expect(nextExpiry(INITIAL_STATE, 0)).toBeNull();
  });
});

describe("announcements: account isolation (ADR 015)", () => {
  it("another person starts on All with nothing closed; closed cars return on the next read", () => {
    const own = run(
      { ...INITIAL_STATE, mode: "mute" },
      publish([A, D], T0),
      { type: "closeEntry", listingId: A },
    );
    const next = run(own, { type: "accountChanged" }, recover([A, D], T0 + 1, false));
    expect(next.mode).toBe("all");
    expect(next.closed).toEqual([]);
    expect(next.entries.map((entry) => entry.event.listing_id).sort()).toEqual([A, D].sort());
    expect(next.banner).toBeNull();
  });
});

describe("announcements: restored choices (056 Demo I)", () => {
  it("closes what the person closed before, even if a read listed it meanwhile, and applies Mute", () => {
    const meanwhile = run(INITIAL_STATE, publish([A, D], T0));
    expect(meanwhile.banner?.listingIds).toEqual([A, D]);
    const restored = run(meanwhile, { type: "choicesRestored", choices: { mode: "mute", closed: [A], watch: null } });
    expect(restored.mode).toBe("mute");
    expect(restored.closed).toEqual([A]);
    expect(restored.entries.map((entry) => entry.event.listing_id)).toEqual([D]);
    expect(restored.banner).toBeNull();
  });

  it("restored progress keeps what this mount already saw", () => {
    const state = run(INITIAL_STATE, publish([A], T0), {
      type: "progressRestored",
      progress: { cursor: "c-old", seen: { [B]: T0 - 1 } },
    });
    expect(state.seen).toEqual({ [A]: T0, [B]: T0 - 1 });
    expect(state.cursor).toBe(`c-${A}`);
  });
});

describe("announcements: tab storage (NEW-4)", () => {
  it("keeps only the cursor and the seen listing IDs, never choices or an account", () => {
    const state = run({ ...INITIAL_STATE, mode: "mute" }, publish([A], T0), { type: "closeEntry", listingId: A });
    saveAnnouncements(sessionStorage, state);
    const stored = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}");
    expect(Object.keys(stored).sort()).toEqual(["cursor", "seen"]);
    expect(JSON.stringify(stored)).not.toContain("Audi");
    expect(takeSavedAnnouncements(sessionStorage)).toEqual({ seen: { [A]: T0 }, cursor: `c-${A}` });
  });

  it("strips an older entry's user ID, choices and unknown fields, and rewrites it", () => {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        mode: "mute",
        closed: [A],
        account: "u-1",
        cursor: "c-9",
        seen: { [A]: T0, "u-1": T0, [B]: "soon" },
        email: "noa@example.com",
      }),
    );
    expect(takeSavedAnnouncements(sessionStorage)).toEqual({ cursor: "c-9", seen: { [A]: T0 } });
    expect(JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "{}")).toEqual({ cursor: "c-9", seen: { [A]: T0 } });
  });

  it("keeps the readable fields of a damaged entry and drops the rest", () => {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ cursor: 7, seen: [A] }));
    expect(takeSavedAnnouncements(sessionStorage)).toEqual({ cursor: null, seen: {} });
  });

  it("removes anything unreadable", () => {
    for (const raw of ["{not json", "[]", '"u-1"', "42"]) {
      sessionStorage.setItem(STORAGE_KEY, raw);
      expect(takeSavedAnnouncements(sessionStorage)).toBeNull();
      expect(sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    }
    expect(takeSavedAnnouncements(sessionStorage)).toBeNull();
  });

  it("keeps working when storage throws on every call", () => {
    const blocked = {
      getItem: () => {
        throw new DOMException("blocked", "SecurityError");
      },
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
      removeItem: () => {
        throw new DOMException("blocked", "SecurityError");
      },
    } as unknown as Storage;
    expect(takeSavedAnnouncements(blocked)).toBeNull();
    expect(() => saveAnnouncements(blocked, INITIAL_STATE)).not.toThrow();
  });
});

describe("announcements: 056I watch (MATCH-1, I5)", () => {
  const audi = tabWatch({ make_code: ["audi"] });

  it("an approved watch turns on Matches only; clearing it falls back to All", () => {
    const watching = run(INITIAL_STATE, { type: "watchSet", watch: audi, person: 0 });
    expect(watching).toMatchObject({ watch: audi, mode: "matches" });
    expect(run(watching, { type: "watchCleared" })).toMatchObject({ watch: null, mode: "all" });
    const muted = run(watching, { type: "setMode", mode: "mute" }, { type: "watchCleared" });
    expect(muted).toMatchObject({ watch: null, mode: "mute" });
  });

  it("another person in the tab loses the watch, and a late answer for the last one is refused", () => {
    const watching = run(INITIAL_STATE, { type: "watchSet", watch: audi, person: 0 });
    const switched = run(watching, { type: "accountChanged" });
    expect(switched).toMatchObject({ watch: null, mode: "all", person: 1 });
    expect(run(switched, { type: "watchSet", watch: audi, person: 0 })).toBe(switched);
  });

  it("restored choices bring the watch back with its mode", () => {
    const restored = run(INITIAL_STATE, { type: "choicesRestored", choices: { mode: "matches", closed: [], watch: audi } });
    expect(restored).toMatchObject({ watch: audi, mode: "matches" });
  });

  it("filters only banners: every new car is still listed under Just listed", () => {
    const mazda = live(B, { match: { ...listingLiveEvent().match, make_code: "mazda" } });
    const watching = run(INITIAL_STATE, { type: "watchSet", watch: audi, person: 0 });
    const state = run(watching, { type: "published", events: [mazda], now: T0, serverNow: T0, wanted: passesFilter });
    expect(state.banner).toBeNull();
    expect(state.entries.map((entry) => entry.event.listing_id)).toEqual([B]);
  });
});
