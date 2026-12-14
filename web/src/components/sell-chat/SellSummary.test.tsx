import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CarCard, PersonalImportCard, SellerListingOut } from "@/lib/api/types";
import { draftListing, GENERATED_TEXT, PLATES, plateLookup } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { SellSummary, type ReadyDraft } from "./SellSummary";
import { useSellChat } from "./useSellChat";

const NOW = Date.parse("2026-12-14T10:00:00Z");
const DRAFT: ReadyDraft = { plate: PLATES.ok, mileage: 90000, starting_price: 60000, duration: "24h" };
const CAR = plateLookup(PLATES.ok).car as CarCard;
const PERSONAL_IMPORT: PersonalImportCard = { plate: PLATES.ok_personal_import, status: "personal_import" };

/** The text route answers with `text` (a promise the test can hold back); create answers 201. */
function stubApi(text: () => Promise<Response>) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url === "/api/listing/listings/text") return text();
    if (url === "/api/listing/listings") return jsonResponse(201, draftListing(NOW));
    throw new Error(`unexpected call to ${url}`);
  });
}

function createBody(fetchMock: ReturnType<typeof stubApi>): Record<string, unknown> {
  const call = fetchMock.mock.calls.find(([url]) => String(url) === "/api/listing/listings");
  return JSON.parse(String(call?.[1]?.body));
}

/** The summary inside the chat's real conversation, which it tells of the created draft. */
function SummaryInChat({ car, onCreated }: { car: CarCard | PersonalImportCard; onCreated: (listing: SellerListingOut) => void }) {
  const chat = useSellChat();
  return <SellSummary draft={DRAFT} car={car} chat={{ ...chat, created: onCreated }} />;
}

function renderSummary(car: CarCard | PersonalImportCard = CAR) {
  const onCreated = vi.fn<(listing: SellerListingOut) => void>();
  renderInApp(<SummaryInChat car={car} onCreated={onCreated} />);
  return onCreated;
}

describe("059E E1, E2: the chat creates the draft without waiting for any text", () => {
  it("E2: while the description is still being written, Create draft works and sends no title", async () => {
    const fetchMock = stubApi(() => new Promise<Response>(() => {}));
    const onCreated = renderSummary();
    expect(screen.getByRole("status")).toHaveTextContent("Writing the description.");
    expect(screen.getByText("The title comes from the registry. You can change it in the draft.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    const body = createBody(fetchMock);
    expect(body).not.toHaveProperty("title");
    expect(body).not.toHaveProperty("title_overrides");
    expect(body.description).toEqual({});
  });

  it.each([
    ["offline", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["timeout", () => Promise.resolve(jsonResponse(503, { status: 503, code: "text_unavailable", request_id: "r" }))],
    ["invalid model result", () => Promise.resolve(jsonResponse(502, { status: 502, code: "bad_gateway", request_id: "r" }))],
  ])("E2: a failed description (%s) still offers Create draft, and never the form alone", async (_name, text) => {
    const fetchMock = stubApi(text);
    const onCreated = renderSummary();
    expect(await screen.findByText(/The description could not be written\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect(createBody(fetchMock)).not.toHaveProperty("title");
    expect(fetchMock.mock.calls.filter(([url]) => String(url) === "/api/listing/listings/text")).toHaveLength(1);
  });

  it("E1: a written description goes along; the written title never does", async () => {
    const fetchMock = stubApi(() => Promise.resolve(jsonResponse(200, GENERATED_TEXT)));
    renderSummary();
    expect(await screen.findByText(GENERATED_TEXT.description.en)).toBeInTheDocument();
    expect(screen.queryByText(GENERATED_TEXT.title.en)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    await waitFor(() => expect(createBody(fetchMock).description).toEqual(GENERATED_TEXT.description));
    expect(createBody(fetchMock)).not.toHaveProperty("title");
  });

  it("E1: a personal import makes no text request and can still be created", async () => {
    const fetchMock = stubApi(() => Promise.reject(new Error("no text for an import")));
    const onCreated = renderSummary(PERSONAL_IMPORT);
    expect(screen.getByText("A personal import gets no written description. You can still create the draft.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(["/api/listing/listings"]);
  });
});
