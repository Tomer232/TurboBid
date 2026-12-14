import type { Page } from "@playwright/test";

/** 056 Demo B: a stand-in for Google Identity Services. No browser test reaches Google. */
export const GOOGLE_SCRIPT = "https://accounts.google.com/gsi/client";

// Draws one button; a click returns a credential for the configured email with the nonce the
// page initialized it with, as the real popup flow does. `__fakeGoogleCancel` closes it instead.
const FAKE_GOOGLE_IDENTITY = `
window.google = { accounts: { id: {
  initialize(config) { window.__gis = config; },
  renderButton(parent, options) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = options.locale === "he" ? "המשך עם Google" : "Continue with Google";
    button.onclick = () => {
      if (window.__fakeGoogleCancel) return;
      window.__gis.callback({ credential: "mock-google:" + window.__gis.nonce + ":" + window.__fakeGoogleEmail });
    };
    parent.append(button);
  },
} } };
`;

/** Every request to Google is answered locally: the script by the fake, anything else refused. */
export async function useFakeGoogle(page: Page, email = "noa.google@example.test"): Promise<void> {
  await page.addInitScript((address) => {
    (window as unknown as { __fakeGoogleEmail: string }).__fakeGoogleEmail = address;
  }, email);
  await page.route("https://accounts.google.com/**", (route) =>
    route.request().url() === GOOGLE_SCRIPT
      ? route.fulfill({ contentType: "text/javascript", body: FAKE_GOOGLE_IDENTITY })
      : route.abort(),
  );
}

/** Google is unreachable, as behind a blocking network or inside some in-app browsers. */
export async function blockGoogle(page: Page): Promise<void> {
  await page.route("https://accounts.google.com/**", (route) => route.abort());
}

/** The fake's button, in either language. */
export function googleButton(page: Page) {
  return page.getByRole("button", { name: /Continue with Google|המשך עם Google/ });
}
