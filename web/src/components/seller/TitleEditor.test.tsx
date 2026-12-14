import { fireEvent, screen, waitFor } from "@testing-library/react";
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
    fireEvent.click(screen.getAllByRole("button", { name: "Restore automatic" })[0]);
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(patchBodies(fetchMock)).toEqual([{ title_overrides: { en: null } }]);
  });

  it("a legacy title can return to the automatic one; an automatic one offers no restore", () => {
    stubPatch(() => jsonResponse(200, automaticDraft()));
    const legacy: TitledListing = { ...draftListing(NOW), title_automatic: AUTOMATIC };
    renderEditor(legacy);
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    expect(screen.getByLabelText("Title in English")).toHaveValue(legacy.title.en);
    expect(screen.getAllByRole("button", { name: "Restore automatic" })).toHaveLength(2);
  });

  it("Save with nothing changed only closes the panel", () => {
    const fetchMock = stubPatch(() => jsonResponse(200, automaticDraft()));
    renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Edit title" }));
    expect(screen.queryByRole("button", { name: "Restore automatic" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save title" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Edit title" })).toBeInTheDocument();
  });
});
