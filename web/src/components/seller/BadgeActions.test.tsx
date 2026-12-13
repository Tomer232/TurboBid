import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BadgeActionOut } from "@/lib/api/types";
import {
  claimsPeriodAction,
  LISTING_IDS,
  mileageConflictAction,
  serviceGapAction,
} from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { BadgeActions } from "./BadgeActions";

const REVISION = 1;

let showEvaluation: (revision: number, actions: BadgeActionOut[]) => void = () => undefined;

/** The list as the seller page holds it: a later evaluation replaces the revision and actions. */
function SellerPageActions({ initial, reload, onFiles }: { initial: BadgeActionOut[]; reload: () => Promise<void>; onFiles: (files: File[]) => void }) {
  const [evaluation, setEvaluation] = useState({ revision: REVISION, actions: initial });
  useEffect(() => {
    showEvaluation = (revision, actions) => setEvaluation({ revision, actions });
  }, []);
  return (
    <BadgeActions listingId={LISTING_IDS.live} revision={evaluation.revision} actions={evaluation.actions} onFiles={onFiles} reload={reload} />
  );
}

function renderActions(actions: BadgeActionOut[], { locale = "en" as "en" | "he" } = {}) {
  const reload = vi.fn(() => Promise.resolve());
  const onFiles = vi.fn();
  const view = renderInApp(<SellerPageActions initial={actions} reload={reload} onFiles={onFiles} />, { locale });
  return { ...view, reload, onFiles };
}

function answerChoices(...responses: Response[]) {
  const fetchMock = vi.spyOn(globalThis, "fetch");
  for (const response of responses) fetchMock.mockResolvedValueOnce(response);
  return fetchMock;
}

function sentChoice(fetchMock: ReturnType<typeof answerChoices>, call = 0) {
  const [url, init] = fetchMock.mock.calls[call];
  return { url: String(url), method: init?.method, body: JSON.parse(String(init?.body)) };
}

function action(id: string): HTMLElement {
  return document.querySelector<HTMLElement>(`[data-action="${id}"]`)!;
}

afterEach(() => vi.restoreAllMocks());

describe("051c private actions on the seller page", () => {
  it.each([
    ["en", "Missing period: 07/2024 – 07/2026.", "Accepted evidence: Insurance claims report.", "It would complete: Claims history."],
    ["he", "תקופה חסרה: מ־7.2024 עד 7.2026.", "מסמכים מתאימים: דוח תביעות ביטוח.", "זה ישלים: היסטוריית תביעות."],
  ] as const)("AC-2: in %s, the Audi's one request names the missing months, the evidence and the exact gain", (locale, period, accepted, benefit) => {
    renderActions([claimsPeriodAction()], { locale });
    const item = action(claimsPeriodAction().id);
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(item).toHaveTextContent(period);
    expect(item).toHaveTextContent(accepted);
    expect(item.querySelector("[data-benefit]")).toHaveTextContent(benefit);
    expect(within(item).getByRole("button", { name: locale === "en" ? "Upload a document" : "העלאת מסמך" })).toBeInTheDocument();
    expect(within(item).getByRole("button", { name: locale === "en" ? "I don’t have it" : "אין לי את המסמך" })).toBeInTheDocument();
  });

  it("dismiss then reopen: each choice is bound to the evaluation shown, refreshes, and grants nothing", async () => {
    const fetchMock = answerChoices(jsonResponse(200, { evaluation_revision: 2, badge_actions: [] }));
    const { reload } = renderActions([claimsPeriodAction()]);
    await userEvent.click(screen.getByRole("button", { name: "I don’t have it" }));
    expect(sentChoice(fetchMock)).toEqual({
      url: `/api/listing/listings/${LISTING_IDS.live}/badge-actions/${claimsPeriodAction().id}`,
      method: "PUT",
      body: { evaluation_revision: REVISION, choice: "dismiss" },
    });
    expect(reload).toHaveBeenCalledOnce();

    const dismissed = { ...claimsPeriodAction(), dismissed: true, allowed_choices: ["reopen" as const] };
    act(() => showEvaluation(2, [dismissed]));
    const set = screen.getByRole("region", { name: "Set aside" });
    expect(set).toHaveTextContent("No credit is given while an item is set aside.");
    expect(within(set).queryByRole("button", { name: "Upload a document" })).not.toBeInTheDocument();
    expect(within(set).getByRole("button", { name: "Reopen" })).toBeInTheDocument();
  });

  it("a stale choice says so, refreshes the preview and leaves the buttons usable", async () => {
    answerChoices(jsonResponse(409, { status: 409, code: "stale_badge_action", request_id: "r" }));
    const { reload } = renderActions([claimsPeriodAction()]);
    await userEvent.click(screen.getByRole("button", { name: "I don’t have it" }));
    expect(screen.getByRole("alert")).toHaveTextContent("This item changed after a newer check. Review the updated preview and choose again.");
    expect(reload).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "I don’t have it" })).toBeEnabled();
  });

  it("another failure keeps the item and asks to try again, without a refresh", async () => {
    answerChoices(jsonResponse(503, { status: 503, code: "service_unavailable", request_id: "r" }));
    const { reload } = renderActions([claimsPeriodAction()]);
    await userEvent.click(screen.getByRole("button", { name: "I don’t have it" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Your choice was not saved. Try again.");
    expect(reload).not.toHaveBeenCalled();
  });

  it("AC-4, AC-12: a service gap asks for an explicit account and warns before a missed service is confirmed", async () => {
    const fetchMock = answerChoices(jsonResponse(200, { evaluation_revision: 2, badge_actions: [] }));
    renderActions([serviceGapAction()]);
    const confirm = screen.getByRole("button", { name: "Confirm" });
    expect(confirm).toBeDisabled();
    expect(screen.getAllByRole("radio").map((radio) => radio.closest("label")?.textContent)).toEqual([
      "Serviced, but I have no records",
      "The car was stored or unused",
      "No service was done",
    ]);
    await userEvent.click(screen.getByRole("radio", { name: "No service was done" }));
    expect(screen.getByRole("status")).toHaveTextContent("Buyers will see a yellow Car finding from your statement");
    await userEvent.click(confirm);
    expect(sentChoice(fetchMock).body).toEqual({ evaluation_revision: REVISION, choice: "missed_service", confirmed: true });
  });

  it("AC-8: a conflict shows both values, previews red, and needs a fresh acknowledgement on every evaluation", async () => {
    renderActions([mileageConflictAction()]);
    const item = action(mileageConflictAction().id);
    expect([...item.querySelectorAll("[data-source-values] li")].map((line) => line.textContent)).toEqual([
      "Mileage (km) — Your entry: 60,000",
      "Mileage (km) — Odometer photo: 85,000",
    ]);
    expect(item).toHaveTextContent("buyers see a red Seller shield");
    const proceed = screen.getByRole("button", { name: "Proceed with this conflict" });
    expect(proceed).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox", { name: "I understand buyers will see this conflict." }));
    expect(proceed).toBeEnabled();

    // A replacement upload produced a new evaluation: the old tick does not carry over.
    act(() => showEvaluation(2, [mileageConflictAction()]));
    expect(screen.getByRole("checkbox", { name: "I understand buyers will see this conflict." })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Proceed with this conflict" })).toBeDisabled();
  });

  it("a hard block offers correction or replacement, never acknowledgement", () => {
    renderActions([{ ...mileageConflictAction(), blocking: true, allowed_choices: [] }]);
    expect(screen.getByText(/This blocks publication/)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Upload a document" })).toBeInTheDocument();
  });

  it("051c: quiet evidence and recorded answers do not prompt for another decision", () => {
    renderActions([
      { ...serviceGapAction(), kind: "missing_evidence", prompt: false },
      { ...mileageConflictAction(), response: "acknowledge_conflict", allowed_choices: [] },
    ]);
    expect(screen.getByText("You acknowledged this conflict.")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it.each([
    [
      "en",
      ["The vehicle licence is missing.", "It would complete: Vehicle licence."],
      ["A photo of the gauge cluster showing the odometer is missing.", "It would complete: Odometer photo."],
    ],
    [
      "he",
      ["חסר רישיון רכב.", "זה ישלים: רישיון רכב."],
      ["חסרה תמונת לוח המחוונים עם מד המרחק.", "זה ישלים: תמונת מד מרחק."],
    ],
  ] as const)("051c: in %s, the licence and the odometer photo each name their own item and gain", (locale, licence, odometer) => {
    const basics: BadgeActionOut = { ...claimsPeriodAction(), missing: [], affected_groups: ["seller.basics"] };
    const licenceAction: BadgeActionOut = { ...basics, id: "ac000000-0000-4000-8000-0000000000a1", reason_code: "vehicle_licence_missing", item: "vehicle_licence", document_types: ["vehicle_licence"] };
    const odometerAction: BadgeActionOut = { ...basics, id: "ac000000-0000-4000-8000-0000000000a2", reason_code: "odometer_photo_missing", item: "odometer_photo", document_types: ["odometer_photo"] };
    renderActions([licenceAction, odometerAction], { locale });
    for (const [id, [title, benefit]] of [[licenceAction.id, licence], [odometerAction.id, odometer]] as const) {
      const item = action(id);
      expect(item.querySelector("p")?.textContent).toBe(title);
      expect(item.querySelector("[data-benefit]")?.textContent).toBe(benefit);
    }
  });

  it("an empty list shows nothing", () => {
    renderActions([]);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });
});
