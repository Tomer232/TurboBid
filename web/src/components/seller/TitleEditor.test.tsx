import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { SellerListingOut } from "@/lib/api/types";
import type { TitledListing } from "./TitleEditor";
import { draftListing } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { TitleEditor } from "./TitleEditor";

const NOW = Date.parse("2026-12-14T10:00:00Z");
const AUTOMATIC = { he: "Kia Picanto 2018", en: "Kia Picanto 2018" };

function automaticDraft(): TitledListing {
  return {
    ...draftListing(NOW),
    title: AUTOMATIC,
    title_source: { he: "automatic", en: "automatic" },
    title_automatic: AUTOMATIC,
  };
}

function stubPatch(answer: (body: Record<string, unknown>) => Response) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.startsWith("/api/listing/listings/") && init?.method === "PATCH") {
      return answer(JSON.parse(String(init.body)));
    }
    throw new Error(`unexpected call to ${url}`);
  });
}

function patchBodies(fetchMock: ReturnType<typeof stubPatch>): unknown[] {
  return fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
}

function renderEditor(listing: TitledListing = automaticDraft(), locale: "en" | "he" = "en") {
  const onSaved = vi.fn<(listing: SellerListingOut) => void>();
  renderInApp(<TitleEditor listing={listing} onSaved={onSaved} />, { locale });
  return onSaved;
}

describe("059E AT-5, E3: Edit title in the preview", () => {
  it("is collapsed by default, and Cancel sends nothing", () => {
    const fetchMock = stubPatch(() => jsonResponse(200, automaticDraft()));
    renderEditor();
    expect(screen.queryByLabelText("Title in English")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title in English"), { target: { value: "Picanto, one owner" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Title in English")).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("opens with the page's language first and each language in its own direction", () => {
    stubPatch(() => jsonResponse(200, automaticDraft()));
    renderEditor(automaticDraft(), "he");
    fireEvent.click(screen.getByRole("button", { name: "עריכת הכותרת" }));
    const fields = screen.getAllByRole("textbox");
    expect(fields.map((field) => field.getAttribute("lang"))).toEqual(["he", "en"]);
    expect(fields[0]).toHaveAttribute("dir", "rtl");
  });

  it.each([
    ["en", "Title in English", { en: "Picanto, one owner" }],
    ["he", "Title in Hebrew", { he: "פיקנטו שמורה" }],
  ] as const)("saves a %s-only override and leaves the other language out", async (language, label, sent) => {
    const saved = { ...automaticDraft(), title: { ...AUTOMATIC, ...sent } };
    const fetchMock = stubPatch(() => jsonResponse(200, saved));
    const onSaved = renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText(label), { target: { value: `  ${sent[language as keyof typeof sent]}  ` } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(patchBodies(fetchMock)).toEqual([{ title_overrides: sent }]);
    expect(screen.getByRole("status")).toHaveTextContent("Title saved.");
  });

  it("saves both languages at once", async () => {
    const fetchMock = stubPatch(() => jsonResponse(200, automaticDraft()));
    renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title in English"), { target: { value: "Picanto, one owner" } });
    fireEvent.change(screen.getByLabelText("Title in Hebrew"), { target: { value: "פיקנטו שמורה" } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    await waitFor(() => expect(patchBodies(fetchMock)).toEqual([
      { title_overrides: { he: "פיקנטו שמורה", en: "Picanto, one owner" } },
    ]));
  });

  it("an invalid edit stays editable with its error, sends nothing, and Cancel still works", () => {
    const fetchMock = stubPatch(() => jsonResponse(200, automaticDraft()));
    renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title in English"), { target: { value: "Kia" } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    expect(screen.getByLabelText("Title in English")).toHaveValue("Kia");
    expect(screen.getByLabelText("Title in English")).toHaveAccessibleDescription(/This is too short\.|at least/i);
    fireEvent.change(screen.getByLabelText("Title in English"), { target: { value: "x".repeat(121) } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    expect(screen.getByLabelText("Title in English")).toHaveAccessibleDescription(/This is too long\./);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Edit title" })).toBeInTheDocument();
  });

  it("shows listing-service's refusal on the language it names", async () => {
    stubPatch(() =>
      jsonResponse(422, {
        status: 422,
        code: "validation_error",
        request_id: "r",
        errors: [{ field: "title_overrides.en", message: "string_too_long" }],
      }),
    );
    renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title in English"), { target: { value: "Picanto, one owner" } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Title in English")).toHaveAccessibleDescription(/This is too long\./),
    );
    expect(screen.getByLabelText("Title in English")).toHaveValue("Picanto, one owner");
  });

  it("an unauthorized save shows its problem and keeps the text", async () => {
    stubPatch(() => jsonResponse(403, { status: 403, code: "not_owner", request_id: "r" }));
    renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title in English"), { target: { value: "Picanto, one owner" } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByLabelText("Title in English")).toHaveValue("Picanto, one owner");
  });

  it("Restore automatic clears one override and names the automatic title", async () => {
    const edited: TitledListing = {
      ...automaticDraft(),
      title: { he: "פיקנטו שמורה", en: "Picanto, one owner" },
      title_source: { he: "manual", en: "manual" },
    };
    const fetchMock = stubPatch(() => jsonResponse(200, automaticDraft()));
    const onSaved = renderEditor(edited);
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    expect(screen.getAllByText("Automatic title:")).toHaveLength(2);
    expect(screen.getByLabelText("Title in English")).toHaveAccessibleDescription(/Edited by you/);
    fireEvent.click(screen.getByRole("button", { name: "Restore automatic English title" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(patchBodies(fetchMock)).toEqual([{ title_overrides: { en: null } }]);
  });

  it("a legacy title can return to the automatic one; an automatic one offers no restore", () => {
    stubPatch(() => jsonResponse(200, automaticDraft()));
    const legacy: TitledListing = { ...draftListing(NOW), title_automatic: AUTOMATIC };
    renderEditor(legacy);
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    expect(screen.getByLabelText("Title in English")).toHaveValue(legacy.title.en);
    expect(screen.getByRole("button", { name: "Restore automatic English title" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore automatic Hebrew title" })).toBeInTheDocument();
  });

  it("Save with nothing changed only closes the panel", () => {
    const fetchMock = stubPatch(() => jsonResponse(200, automaticDraft()));
    renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    expect(screen.queryByRole("button", { name: /Restore automatic/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Edit title" })).toBeInTheDocument();
  });
});

/** A PATCH answer the test releases when it chooses, to look at the editor while it waits. */
function holdPatches() {
  const held: { body: Record<string, unknown>; release: (response: Response) => void }[] = [];
  const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = String(input);
    if (!url.startsWith("/api/listing/listings/") || init?.method !== "PATCH") {
      throw new Error(`unexpected call to ${url}`);
    }
    return new Promise<Response>((release) => held.push({ body: JSON.parse(String(init.body)), release }));
  });
  return { held, fetchMock };
}

function editedDraft(): TitledListing {
  return {
    ...automaticDraft(),
    title: { he: "פיקנטו שמורה", en: "Picanto, one owner" },
    title_source: { he: "manual", en: "manual" },
  };
}

function restoredEnglish(): TitledListing {
  return { ...editedDraft(), title: { he: "פיקנטו שמורה", en: AUTOMATIC.en }, title_source: { he: "manual", en: "automatic" } };
}

describe("059E E3 corrections: restoring one language keeps the other's unsaved edit", () => {
  it.each([
    ["en", "Edit title", "Restore automatic English title", "Title in Hebrew", "פיקנטו, בעלים אחד"],
    ["he", "עריכת הכותרת", "חזרה לכותרת האוטומטית באנגלית", "כותרת בעברית", "פיקנטו, בעלים אחד"],
  ] as const)("in %s: sends only the restore, keeps the Hebrew text, then Save sends only that edit", async (locale, edit, restore, hebrewLabel, hebrew) => {
    const restored = restoredEnglish();
    const edited = { ...restored, title: { ...restored.title, he: hebrew } };
    const answers = [restored, edited];
    const fetchMock = stubPatch(() => jsonResponse(200, answers.shift()));
    const onSaved = renderEditor(editedDraft(), locale);
    fireEvent.click(screen.getByRole("button", { name: edit }));
    fireEvent.change(screen.getByLabelText(hebrewLabel), { target: { value: hebrew } });
    fireEvent.click(screen.getByRole("button", { name: restore }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(restored));
    expect(screen.getByLabelText(hebrewLabel)).toHaveValue(hebrew);
    const englishLabel = locale === "en" ? "Title in English" : "כותרת באנגלית";
    expect(screen.getByLabelText(englishLabel)).toHaveValue(AUTOMATIC.en);
    expect(screen.queryByRole("button", { name: restore })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: locale === "en" ? "Save title" : "שמירת הכותרת" }));
    await waitFor(() => expect(onSaved).toHaveBeenLastCalledWith(edited));
    expect(patchBodies(fetchMock)).toEqual([{ title_overrides: { en: null } }, { title_overrides: { he: hebrew } }]);
    expect(screen.queryByLabelText(hebrewLabel)).not.toBeInTheDocument();
  });

  it("keeps an invalid unsaved edit exactly as typed, and Cancel discards it without undoing the restore", async () => {
    const fetchMock = stubPatch(() => jsonResponse(200, restoredEnglish()));
    const onSaved = renderEditor(editedDraft());
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title in Hebrew"), { target: { value: " ab " } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    expect(screen.getByLabelText("Title in Hebrew")).toHaveAccessibleDescription(/This is too short\./);
    fireEvent.click(screen.getByRole("button", { name: "Restore automatic English title" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(screen.getByLabelText("Title in Hebrew")).toHaveValue(" ab ");
    expect(screen.getByLabelText("Title in English")).toHaveAccessibleDescription(/Automatic/);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Title in Hebrew")).not.toBeInTheDocument();
    expect(patchBodies(fetchMock)).toEqual([{ title_overrides: { en: null } }]);
  });

  it("with no other edit, a restore closes the panel as before", async () => {
    stubPatch(() => jsonResponse(200, restoredEnglish()));
    renderEditor(editedDraft());
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.click(screen.getByRole("button", { name: "Restore automatic English title" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Title saved.");
    expect(screen.queryByLabelText("Title in English")).not.toBeInTheDocument();
  });

  it("names each restore action by its language in Hebrew too", () => {
    stubPatch(() => jsonResponse(200, automaticDraft()));
    renderEditor(editedDraft(), "he");
    fireEvent.click(screen.getByRole("button", { name: "עריכת הכותרת" }));
    expect(screen.getByRole("button", { name: "חזרה לכותרת האוטומטית בעברית" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "חזרה לכותרת האוטומטית באנגלית" })).toBeInTheDocument();
  });
});

describe("059E E3 corrections: nothing typed is lost while a save or restore is pending", () => {
  it("locks both fields and every action until the save answers, then keeps the text on failure for a retry", async () => {
    const { held, fetchMock } = holdPatches();
    const onSaved = renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title in English"), { target: { value: "Picanto, one owner" } });
    fireEvent.change(screen.getByLabelText("Title in Hebrew"), { target: { value: "פיקנטו שמורה" } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    await waitFor(() => expect(held).toHaveLength(1));
    expect(screen.getByLabelText("Title in English")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Title in Hebrew")).toHaveAttribute("readonly");
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await act(async () => held[0].release(jsonResponse(503, { status: 503, code: "unavailable", request_id: "r" })));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByLabelText("Title in English")).toHaveValue("Picanto, one owner");
    expect(screen.getByLabelText("Title in Hebrew")).toHaveValue("פיקנטו שמורה");
    expect(screen.getByLabelText("Title in English")).not.toHaveAttribute("readonly");
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    await waitFor(() => expect(held).toHaveLength(2));
    const saved = { ...automaticDraft(), title: { he: "פיקנטו שמורה", en: "Picanto, one owner" } };
    await act(async () => held[1].release(jsonResponse(200, saved)));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(held.map(({ body }) => body)).toEqual([
      { title_overrides: { he: "פיקנטו שמורה", en: "Picanto, one owner" } },
      { title_overrides: { he: "פיקנטו שמורה", en: "Picanto, one owner" } },
    ]);
  });

  it("locks both fields while a restore is pending and keeps them on failure", async () => {
    const { held } = holdPatches();
    const onSaved = renderEditor(editedDraft());
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title in Hebrew"), { target: { value: "פיקנטו, בעלים אחד" } });
    fireEvent.click(screen.getByRole("button", { name: "Restore automatic English title" }));
    await waitFor(() => expect(held).toHaveLength(1));
    expect(screen.getByLabelText("Title in Hebrew")).toHaveAttribute("readonly");
    expect(screen.getByRole("button", { name: "Restore automatic Hebrew title" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await act(async () => held[0].release(jsonResponse(503, { status: 503, code: "unavailable", request_id: "r" })));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Title in Hebrew")).toHaveValue("פיקנטו, בעלים אחד");
    expect(screen.getByLabelText("Title in English")).toHaveValue("Picanto, one owner");
  });

  it("an answer that arrives after the editor is gone changes nothing", async () => {
    const { held } = holdPatches();
    const onSaved = vi.fn<(listing: SellerListingOut) => void>();
    const { unmount } = renderInApp(<TitleEditor listing={automaticDraft()} onSaved={onSaved} />, { locale: "en" });
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title in English"), { target: { value: "Picanto, one owner" } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    await waitFor(() => expect(held).toHaveLength(1));
    unmount();
    await act(async () => held[0].release(jsonResponse(200, { ...automaticDraft(), title: { ...AUTOMATIC, en: "Picanto, one owner" } })));
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe("059E E3 corrections: Save sends only real changes", () => {
  const LEGACY: TitledListing = {
    ...automaticDraft(),
    title: { he: "קיה  פיקנטו   2018", en: "Kia  Picanto   2018" },
    title_source: { he: "legacy", en: "legacy" },
  };

  it("opening and saving an untouched legacy title with repeated spaces sends nothing", () => {
    const fetchMock = stubPatch(() => jsonResponse(200, LEGACY));
    renderEditor(LEGACY);
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    expect(screen.getByLabelText("Title in English")).toHaveValue(LEGACY.title.en);
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Edit title" })).toBeInTheDocument();
  });

  it("an edit to one language leaves the other legacy title out of the request", async () => {
    const fetchMock = stubPatch(() => jsonResponse(200, LEGACY));
    renderEditor(LEGACY, "he");
    fireEvent.click(screen.getByRole("button", { name: "עריכת הכותרת" }));
    fireEvent.change(screen.getByLabelText("כותרת באנגלית"), { target: { value: "Kia Picanto, city car" } });
    fireEvent.click(screen.getByRole("button", { name: "שמירת הכותרת" }));
    await waitFor(() => expect(patchBodies(fetchMock)).toEqual([{ title_overrides: { en: "Kia Picanto, city car" } }]));
  });

  it.each([
    ["abc\u{1F697}", "This is too short."],
    ["x".repeat(120) + "\u{1F697}", "This is too long."],
  ])("counts code points as listing-service does: %j is refused before sending", (typed, message) => {
    const fetchMock = stubPatch(() => jsonResponse(200, automaticDraft()));
    renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title in English"), { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    expect(screen.getByLabelText("Title in English")).toHaveAccessibleDescription(new RegExp(message.replace(".", "\\.")));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("119 letters and a car emoji is 120 code points, and is sent", async () => {
    const typed = "x".repeat(119) + "\u{1F697}";
    const fetchMock = stubPatch(() => jsonResponse(200, automaticDraft()));
    renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title in English"), { target: { value: typed } });
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    await waitFor(() => expect(patchBodies(fetchMock)).toEqual([{ title_overrides: { en: typed } }]));
  });
});

/** The editor under a parent that can pass it a newer listing while it is open, as the draft
 * page does when it re-reads the listing. */
function renderRefreshable(first: TitledListing, locale: "en" | "he") {
  const onSaved = vi.fn<(listing: SellerListingOut) => void>();
  let setListing!: (listing: TitledListing) => void;
  function Parent() {
    const [listing, set] = useState(first);
    setListing = set;
    return <TitleEditor listing={listing} onSaved={onSaved} />;
  }
  renderInApp(<Parent />, { locale });
  return { onSaved, refresh: (listing: TitledListing) => act(() => setListing(listing)) };
}

describe("059E E3 follow-up: another writer changes the language this editor left untouched", () => {
  const OTHER = { he: "שמור בחלון אחר", en: "Other session saved this" };

  it.each([
    ["en", "Restore automatic English title", "he", "Title in Hebrew"],
    ["he", "Restore automatic Hebrew title", "en", "Title in English"],
  ] as const)("restoring %s with the other language newer on the server closes the panel and offers nothing stale", async (restoring, restore, other, otherLabel) => {
    const fresh: TitledListing = {
      ...editedDraft(),
      title: { ...editedDraft().title, [restoring]: AUTOMATIC[restoring], [other]: OTHER[other] },
      title_source: { ...editedDraft().title_source!, [restoring]: "automatic" },
    };
    const fetchMock = stubPatch(() => jsonResponse(200, fresh));
    const onSaved = renderEditor(editedDraft());
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.click(screen.getByRole("button", { name: restore }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(fresh));
    expect(screen.queryByLabelText(otherLabel)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Title saved.");
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    expect(screen.getByLabelText(otherLabel)).toHaveValue(OTHER[other]);
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    expect(patchBodies(fetchMock)).toEqual([{ title_overrides: { [restoring]: null } }]);
  });

  it("a real unsaved edit to the other language survives the restore exactly as typed, and Save sends only it", async () => {
    const fresh: TitledListing = {
      ...restoredEnglish(),
      title: { he: OTHER.he, en: AUTOMATIC.en },
    };
    const saved: TitledListing = { ...fresh, title: { he: "פיקנטו, בעלים אחד", en: AUTOMATIC.en } };
    const answers = [fresh, saved];
    const fetchMock = stubPatch(() => jsonResponse(200, answers.shift()));
    renderEditor(editedDraft());
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title in Hebrew"), { target: { value: " פיקנטו,  בעלים אחד " } });
    fireEvent.click(screen.getByRole("button", { name: "Restore automatic English title" }));
    await waitFor(() => expect(screen.getByLabelText("Title in English")).toHaveValue(AUTOMATIC.en));
    expect(screen.getByLabelText("Title in Hebrew")).toHaveValue(" פיקנטו,  בעלים אחד ");
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    await waitFor(() => expect(screen.queryByLabelText("Title in Hebrew")).not.toBeInTheDocument());
    expect(patchBodies(fetchMock)).toEqual([{ title_overrides: { en: null } }, { title_overrides: { he: "פיקנטו, בעלים אחד" } }]);
  });

  it("typing back the original text is no edit: a restore that brings newer text closes the panel", async () => {
    const fresh: TitledListing = { ...restoredEnglish(), title: { he: OTHER.he, en: AUTOMATIC.en } };
    const fetchMock = stubPatch(() => jsonResponse(200, fresh));
    renderEditor(editedDraft());
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title in Hebrew"), { target: { value: "something else" } });
    fireEvent.change(screen.getByLabelText("Title in Hebrew"), { target: { value: ` ${editedDraft().title.he}  ` } });
    fireEvent.click(screen.getByRole("button", { name: "Restore automatic English title" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Title saved.");
    expect(screen.queryByLabelText("Title in Hebrew")).not.toBeInTheDocument();
    expect(patchBodies(fetchMock)).toEqual([{ title_overrides: { en: null } }]);
  });

  it.each(["en", "he"] as const)("in %s: a parent refresh with the panel open shows the newer untouched title and its source, and Save sends nothing", (locale) => {
    const fetchMock = stubPatch(() => jsonResponse(200, automaticDraft()));
    const { refresh } = renderRefreshable(automaticDraft(), locale);
    const words = locale === "en" ? { edit: "Edit title", he: "Title in Hebrew", save: "Save title" } : { edit: "עריכת הכותרת", he: "כותרת בעברית", save: "שמירת הכותרת" };
    fireEvent.click(screen.getByRole("button", { name: words.edit }));
    const refreshed: TitledListing = {
      ...automaticDraft(),
      title: { ...AUTOMATIC, he: OTHER.he },
      title_source: { he: "manual", en: "automatic" },
    };
    refresh(refreshed);
    expect(screen.getByLabelText(words.he)).toHaveValue(OTHER.he);
    expect(screen.getByLabelText(words.he)).toHaveAccessibleDescription(new RegExp(locale === "en" ? "Edited by you" : "נערכה על ידך"));
    fireEvent.click(screen.getByRole("button", { name: words.save }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: words.edit })).toBeInTheDocument();
  });

  it("a parent refresh keeps a real edit to one language and Save sends only that edit", async () => {
    const fetchMock = stubPatch(() => jsonResponse(200, automaticDraft()));
    const { refresh, onSaved } = renderRefreshable(automaticDraft(), "en");
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    fireEvent.change(screen.getByLabelText("Title in English"), { target: { value: "Picanto, one owner" } });
    refresh({ ...automaticDraft(), title: { ...AUTOMATIC, he: OTHER.he } });
    expect(screen.getByLabelText("Title in English")).toHaveValue("Picanto, one owner");
    expect(screen.getByLabelText("Title in Hebrew")).toHaveValue(OTHER.he);
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(patchBodies(fetchMock)).toEqual([{ title_overrides: { en: "Picanto, one owner" } }]);
  });
});
