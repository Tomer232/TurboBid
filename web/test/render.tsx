import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactElement } from "react";
import { vi } from "vitest";
import { QuestionLanguageProvider } from "@/components/questions/QuestionLanguage";
import { SessionContext, type Session } from "@/components/session/SessionProvider";
import { TIME_ZONE } from "@/i18n/format";
import { MESSAGES, QUESTION_LANGUAGE_MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import type { UserOut } from "@/lib/api/types";

interface RenderOptions {
  locale?: Locale;
  /** Signed out by default. */
  user?: UserOut | null;
  /** The session check has not answered yet: no user, signed in or out. */
  sessionPending?: boolean;
  /** The session check's Google header; left out, as from a server without it. */
  googleSignIn?: Session["googleSignIn"];
  unavailable?: boolean;
}

/** Renders a component the way the app does: with a locale's catalogue and a session. */
export function renderInApp(ui: ReactElement, options: RenderOptions = {}) {
  const { locale = "en", googleSignIn, unavailable, sessionPending = false } = options;
  const user = sessionPending ? undefined : (options.user ?? null);
  const setUser = vi.fn();
  const result = render(
    <NextIntlClientProvider
      locale={locale}
      messages={MESSAGES[locale]}
      timeZone={TIME_ZONE}
    >
      <SessionContext.Provider value={{ user, unavailable, googleSignIn, setUser }}>
        <QuestionLanguageProvider catalogues={QUESTION_LANGUAGE_MESSAGES}>{ui}</QuestionLanguageProvider>
      </SessionContext.Provider>
    </NextIntlClientProvider>,
  );
  return { ...result, setUser };
}

/** An API answer for a stubbed fetch: JSON on success, problem+json on an error. */
export function jsonResponse(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": status >= 400 ? "application/problem+json" : "application/json" },
  });
}
