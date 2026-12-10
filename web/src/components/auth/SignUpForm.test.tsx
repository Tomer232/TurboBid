import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { jsonResponse, renderInApp } from "../../../test/render";
import { SignInForm } from "./SignInForm";
import { SignUpForm } from "./SignUpForm";

const englishConfirmationHint =
  "We'll send a confirmation email from AWS Notifications. Click its link once to get TurboBid emails.";
const confirmationHints = [
  {
    locale: "en",
    emailLabel: "Email",
    hint: englishConfirmationHint,
  },
  {
    locale: "he",
    emailLabel: "אימייל",
    hint: "נשלח אליך מייל אישור מ-AWS Notifications. יש ללחוץ על הקישור שבו פעם אחת כדי לקבל מיילים מ-TurboBid.",
  },
] as const;

async function fillAndSend() {
  await userEvent.type(screen.getByLabelText("Email"), "new@example.test");
  await userEvent.type(screen.getByLabelText("Display name"), "Noa");
  await userEvent.type(screen.getByLabelText("Password"), "long-enough-password");
  await userEvent.click(screen.getByRole("button", { name: "Create account" }));
}

describe("sign up (W-5)", () => {
  it.each(confirmationHints)("N-6: shows the $locale confirmation hint on sign-up", ({ locale, emailLabel, hint }) => {
    renderInApp(<SignUpForm nextPath="/" />, { locale });

    expect(screen.getByText(hint)).toBeVisible();
    expect(screen.getByLabelText(emailLabel)).toHaveAccessibleDescription(hint);
  });

  it.each(confirmationHints)("N-6: omits the $locale confirmation hint from sign-in", ({ locale, emailLabel, hint }) => {
    renderInApp(<SignInForm nextPath="/" />, { locale });

    expect(screen.queryByText(hint)).not.toBeInTheDocument();
    expect(screen.getByLabelText(emailLabel)).not.toHaveAccessibleDescription();
  });

  it("sends email, display name, password and the page's locale", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(201, { id: "u-1", display_name: "Noa", locale: "he", created_at: "2026-12-04T10:00:00Z" }),
    );
    const { setUser } = renderInApp(<SignUpForm nextPath="/" />, { locale: "he" });
    await userEvent.type(screen.getByLabelText("אימייל"), "new@example.test");
    await userEvent.type(screen.getByLabelText("שם לתצוגה"), "Noa");
    await userEvent.type(screen.getByLabelText("סיסמה"), "long-enough-password");
    await userEvent.click(screen.getByRole("button", { name: "יצירת חשבון" }));

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/listing/users");
    expect(JSON.parse(String(init?.body))).toEqual({
      email: "new@example.test",
      display_name: "Noa",
      password: "long-enough-password",
      locale: "he",
    });
    expect(setUser).toHaveBeenCalledWith(expect.objectContaining({ display_name: "Noa" }));
  });

  it("AC-9: a 422 shows each field's message next to its field", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(422, {
        status: 422,
        code: "validation_error",
        request_id: "r-2",
        errors: [
          { field: "email", message: "value_error" },
          { field: "display_name", message: "string_too_short" },
        ],
      }),
    );
    renderInApp(<SignUpForm nextPath="/" />);
    await fillAndSend();

    expect(await screen.findByRole("alert")).toHaveTextContent("Some fields need a change.");
    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription(
      `${englishConfirmationHint} This value is not valid.`,
    );
    expect(screen.getByLabelText("Display name")).toHaveAccessibleDescription(
      "Other people see only this name. This is too short.",
    );
    expect(screen.getByLabelText("Password")).toHaveAccessibleDescription("At least 8 characters.");
  });

  it("shows email_taken from its code", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(409, { status: 409, code: "email_taken", request_id: "r-3" }),
    );
    renderInApp(<SignUpForm nextPath="/" />);
    await fillAndSend();
    expect(await screen.findByRole("alert")).toHaveTextContent("An account with this email already exists.");
  });
});
