import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderInApp } from "../../../test/render";
import { DeleteDraft } from "./DeleteDraft";

// PD-4: Delete draft asks again, like deleting a listing, in both languages.

describe("DeleteDraft", () => {
  it("deletes only after the confirmation and closes the dialog", async () => {
    const onDelete = vi.fn().mockResolvedValue(null);
    renderInApp(<DeleteDraft onDelete={onDelete} />);

    fireEvent.click(screen.getByRole("button", { name: "Delete draft" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete this draft?" });
    expect(dialog).toHaveTextContent("This cannot be undone.");
    expect(onDelete).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete draft" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("keeps the dialog open with the refusal when the delete fails", async () => {
    const onDelete = vi.fn().mockResolvedValue({ status: 503, code: "unavailable", request_id: null });
    renderInApp(<DeleteDraft onDelete={onDelete} />);

    fireEvent.click(screen.getByRole("button", { name: "Delete draft" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete draft" }));

    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Delete draft" })).toBeEnabled();
  });

  it("cancels without deleting", async () => {
    const onDelete = vi.fn();
    renderInApp(<DeleteDraft onDelete={onDelete} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete draft" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(onDelete).not.toHaveBeenCalled();
  });

  it("speaks Hebrew", async () => {
    renderInApp(<DeleteDraft onDelete={vi.fn()} />, { locale: "he" });
    fireEvent.click(screen.getByRole("button", { name: "מחיקת הטיוטה" }));
    expect(await screen.findByRole("dialog", { name: "למחוק את הטיוטה?" })).toHaveTextContent("אי אפשר לשחזר אותה.");
  });
});
