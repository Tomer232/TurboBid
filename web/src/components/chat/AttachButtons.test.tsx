import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInApp } from "../../../test/render";
import { AttachButtons } from "./AttachButtons";

function renderCamera() {
  const getUserMedia = vi.fn<() => Promise<MediaStream>>();
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  const onFile = vi.fn();
  const { unmount } = renderInApp(
    <AttachButtons attachLabel="Attach" cameraLabel="Camera" accept={["image/jpeg"]} disabled={false} onFiles={onFile} />,
    { locale: "en" },
  );
  const open = () => userEvent.click(screen.getByRole("button", { name: "Camera" }));
  return { getUserMedia, onFile, open, unmount };
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "mediaDevices");
});

describe("Spec 024 AC-18 (SW-2): camera lifetime", () => {
  for (const action of ["cancel", "unmount", "pagehide"]) {
    for (const late of [false, true]) {
      it(`stops every track when permission arrives ${late ? "after" : "before"} ${action}`, async () => {
        const { getUserMedia, onFile, open, unmount } = renderCamera();
        const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
        const stream = Object.assign(new EventTarget(), { getTracks: () => tracks }) as unknown as MediaStream;
        const permission = Promise.withResolvers<MediaStream>();
        getUserMedia.mockReturnValue(permission.promise);
        expect(getUserMedia).not.toHaveBeenCalled();
        if (!late) permission.resolve(stream);
        await open();
        if (!late) expect(document.querySelector("video")?.srcObject).toBe(stream);
        if (action === "cancel") await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
        if (action === "unmount") unmount();
        if (action === "pagehide") fireEvent(window, new Event("pagehide"));
        if (late) await act(async () => permission.resolve(stream));
        for (const track of tracks) expect(track.stop).toHaveBeenCalledTimes(1);
        expect(onFile).not.toHaveBeenCalled();
      });
    }
  }

  for (const [reason, message] of [["NotAllowedError", "access was denied"], ["NotFoundError", "unavailable"]]) {
    it(`offers the regular picker on ${reason}`, async () => {
      const { getUserMedia, onFile, open } = renderCamera();
      getUserMedia.mockRejectedValue(new DOMException("", reason));
      const picker = vi.spyOn(document.querySelector<HTMLInputElement>('input[type="file"]:not([capture])')!, "click");
      await open();
      expect(await screen.findByRole("alert")).toHaveTextContent(message);
      await userEvent.click(screen.getByRole("button", { name: "Attach a file" }));
      expect(picker).toHaveBeenCalledTimes(1);
      expect(onFile).not.toHaveBeenCalled();
    });
  }
});
