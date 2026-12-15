import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSyncExternalStore } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderInApp } from "../../../test/render";
import { SerialDraftRevision } from "../../../test/serial-draft-revision";
import { inspectDraftFile, uploadDraftFile, type FileInspectionOut } from "./draft-files-api";
import { DraftUploads } from "./DraftUploads";
import { UploadQueue } from "./upload-queue";

vi.mock("./draft-files-api", () => ({
  inspectDraftFile: vi.fn(),
  uploadDraftFile: vi.fn(),
  deleteDraftFile: vi.fn(),
  saveGalleryOrder: vi.fn(),
}));

const INSPECTIONS: Record<string, FileInspectionOut> = {
  "photo.jpg": { kind: "gallery", mileage_km: null, plate_match: "unknown", reason: null },
  "meter.jpg": { kind: "odometer", mileage_km: 85_000, plate_match: "unknown", reason: null },
  "unclear.jpg": { kind: "uncertain", mileage_km: null, plate_match: "unknown", reason: "mixed_content" },
  "wrong.jpg": { kind: "licence", mileage_km: null, plate_match: "mismatch", reason: null },
};

function image(name: string): File {
  return new File(["x"], name, { type: "image/jpeg" });
}

function Uploads({ queue }: { queue: UploadQueue }) {
  const uploads = useSyncExternalStore(queue.subscribe, queue.read, queue.read);
  return <DraftUploads uploads={uploads} queue={queue} />;
}

function renderUploads(locale: "en" | "he" = "en") {
  const onSettled = vi.fn();
  const queue = new UploadQueue({
    draftId: "draft-1",
    revision: new SerialDraftRevision(1, async () => 1),
    storedFiles: [],
    resumedMeterKm: null,
    readFiles: async () => [],
    wait: async () => undefined,
  });
  queue.follow(null, onSettled);
  renderInApp(<Uploads queue={queue} />, { locale });
  const add = (...names: string[]) => act(async () => queue.add(names.map(image)));
  return { onSettled, add };
}

function row(name: string): HTMLElement {
  return screen.getAllByTestId("draft-upload").find((candidate) => within(candidate).queryByText(name))!;
}

beforeEach(() => {
  let revision = 1;
  vi.mocked(inspectDraftFile).mockImplementation(async (_draft, file) => INSPECTIONS[file.name]);
  vi.mocked(uploadDraftFile).mockImplementation(async (_draft, file, purpose, _expected, _operation, onProgress) => {
    onProgress(1);
    revision += 1;
    return { file: { id: `id-${file.name}`, purpose, position: 1, original_filename: file.name, role: "none" }, revision };
  });
});

describe("065D DraftUploads", () => {
  it("shows each file at once, then where it went and the km read from the meter, with no picker of its own", async () => {
    const { onSettled, add } = renderUploads();

    await add("photo.jpg", "meter.jpg");
    expect(screen.getAllByTestId("draft-upload")).toHaveLength(2);

    expect(await within(row("meter.jpg")).findByText(/read from it/i)).toHaveTextContent("85,000");
    expect(within(row("photo.jpg")).getByText("In the photos")).toBeInTheDocument();
    expect(onSettled).toHaveBeenCalledExactlyOnceWith(85_000);
    expect(screen.queryByLabelText(/add photos, licence or odometer/i)).not.toBeInTheDocument();
  });

  it("asks where an unidentified file goes, and stores it where the seller chose", async () => {
    const { onSettled, add } = renderUploads();

    await add("unclear.jpg");
    const held = row("unclear.jpg");
    expect(await within(held).findByText(/could not tell what this file is/i)).toBeInTheDocument();
    expect(uploadDraftFile).not.toHaveBeenCalled();

    await userEvent.click(within(held).getByRole("button", { name: "unclear.jpg is an odometer photo" }));

    expect(await within(row("unclear.jpg")).findByText(/kept privately as the odometer photo/i)).toBeInTheDocument();
    expect(vi.mocked(uploadDraftFile).mock.calls[0][2]).toBe("odometer");
    expect(onSettled).toHaveBeenCalledExactlyOnceWith(null);
  });

  it("offers to replace or remove another car's licence, in Hebrew", async () => {
    const { add } = renderUploads("he");

    await add("wrong.jpg");
    const held = row("wrong.jpg");
    expect(await within(held).findByText(/שייך לרכב אחר/)).toBeInTheDocument();
    expect(within(held).getByRole("button", { name: "החלפת wrong.jpg" })).toBeInTheDocument();

    await userEvent.click(within(held).getByRole("button", { name: "הסרת wrong.jpg" }));

    expect(screen.queryAllByTestId("draft-upload")).toHaveLength(0);
    expect(uploadDraftFile).not.toHaveBeenCalled();
  });
});
