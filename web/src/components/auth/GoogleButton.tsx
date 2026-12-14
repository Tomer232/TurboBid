"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { useSession } from "@/components/session/SessionProvider";
import { Button } from "@/components/ui/button";
import { linkGoogle, signInWithGoogle, startGoogleSignIn } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { GoogleChallengeOut, Problem, UserOut } from "@/lib/api/types";

/** Google Identity Services, loaded only where the button shows (never on ordinary pages). */
export const GOOGLE_IDENTITY_SCRIPT = "https://accounts.google.com/gsi/client";
// 056 Demo B NFR: after this long without an answer the user sees a way to recover.
export const SLOW_SIGN_IN_MS = 10_000;
// In-app browsers (a QR scanner's, a social app's) where Google refuses to sign anyone in.
const EMBEDDED_BROWSER = /\bFBAN|\bFBAV|Instagram|\bLine\/|; wv\)|WebView|GSA\//;

interface GoogleIdentity {
  initialize(config: {
    client_id: string;
    nonce: string;
    ux_mode: "popup";
    callback: (response: { credential?: string }) => void;
  }): void;
  renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
}

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleIdentity } };
  }
}

function neverChanges(): () => void {
  return () => {};
}

function isEmbeddedBrowser(): boolean {
  return EMBEDDED_BROWSER.test(navigator.userAgent);
}

let scriptLoad: Promise<GoogleIdentity> | null = null;

function loadGoogleIdentity(): Promise<GoogleIdentity> {
  const ready = window.google?.accounts?.id;
  if (ready) return Promise.resolve(ready);
  scriptLoad ??= new Promise<GoogleIdentity>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = GOOGLE_IDENTITY_SCRIPT;
    script.async = true;
    script.onload = () => {
      const loaded = window.google?.accounts?.id;
      if (loaded) resolve(loaded);
      else reject(new Error("Google Identity Services did not start"));
    };
    script.onerror = () => reject(new Error("Google Identity Services was blocked"));
    document.head.append(script);
  }).catch((error: unknown) => {
    scriptLoad = null; // a later button may try again
    throw error;
  });
  return scriptLoad;
}

type State =
  | { kind: "starting" }
  | { kind: "ready" }
  | { kind: "off" }
  | { kind: "blocked" }
  | { kind: "sending" }
  | { kind: "slow" }
  | { kind: "problem"; problem: Problem };

interface GoogleButtonProps {
  /** `link` adds Google to the signed-in account instead of signing in. */
  purpose?: "sign_in" | "link";
  onSignedIn: (user: UserOut) => void;
  onProblem?: (problem: Problem) => void;
  /** "or" under the button, before an email form; gone with the button when Google is off. */
  withDivider?: boolean;
  /** Whether to explain the confirmation email a new account gets. Off where the page already
   * says it; never shown for linking, which creates no account. */
  registrationNotice?: boolean;
}

/** Whether to offer Google at all: only once the session check has answered with
 * `X-Google-Sign-In: enabled`. A pending or failed check, a missing or unrecognized header and
 * a disabled one all leave email alone on the page. */
function useGoogleOffered(): boolean {
  const { user, unavailable, googleSignIn } = useSession();
  return !unavailable && user !== undefined && googleSignIn === "enabled";
}

/** 056 Demo B, AUTH-1, AUTH-3: Continue with Google, in the page's language. Each attempt gets
 * its own single-use challenge, and Google's answer to it is sent once. Closing Google's window
 * changes nothing; a failure, an outage or a slow start or answer leaves a way to try again
 * after ten seconds, and email sign-in always stays beside it. Unless the session check said
 * Google is enabled, the button is not shown, its script is not loaded and no challenge is
 * asked for. */
export function GoogleButton({
  purpose = "sign_in",
  onSignedIn,
  onProblem,
  withDivider = false,
  registrationNotice = true,
}: GoogleButtonProps) {
  const t = useTranslations("auth");
  const locale = useLocale();
  const slot = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onSignedIn, onProblem });
  const [state, setState] = useState<State>({ kind: "starting" });
  const [attempt, setAttempt] = useState(0);
  const embedded = useSyncExternalStore(neverChanges, isEmbeddedBrowser, () => false);
  const offered = useGoogleOffered();

  useEffect(() => {
    callbacks.current = { onSignedIn, onProblem };
  });

  useEffect(() => {
    if (!offered) return;
    let active = true;
    let sent = false;
    // Until the button is drawn, and while Google's answer is on its way.
    let slowTimer = setTimeout(() => active && setState({ kind: "slow" }), SLOW_SIGN_IN_MS);
    const abort = new AbortController();

    async function send(challenge: GoogleChallengeOut, credential: string | undefined) {
      // A late callback (after a retry or unmount) or a repeated one sends nothing.
      if (!active || sent || !credential) return;
      sent = true;
      setState({ kind: "sending" });
      clearTimeout(slowTimer);
      slowTimer = setTimeout(() => active && setState({ kind: "slow" }), SLOW_SIGN_IN_MS);
      const signIn = purpose === "link" ? linkGoogle : signInWithGoogle;
      try {
        const user = await signIn({ challenge_id: challenge.challenge_id, credential, locale }, abort.signal);
        if (active) callbacks.current.onSignedIn(user);
      } catch (error) {
        if (!active) return;
        const problem = problemOf(error);
        setState({ kind: "problem", problem });
        callbacks.current.onProblem?.(problem);
      } finally {
        clearTimeout(slowTimer);
      }
    }

    async function start() {
      let challenge: GoogleChallengeOut;
      try {
        challenge = await startGoogleSignIn(locale, purpose);
      } catch (error) {
        clearTimeout(slowTimer);
        const problem = problemOf(error);
        if (active) setState(problem.code === "provider_unavailable" ? { kind: "off" } : { kind: "problem", problem });
        return;
      }
      // Left or turned off while the challenge was on its way: Google's script is not wanted.
      if (!active) return;
      let google: GoogleIdentity;
      try {
        google = await loadGoogleIdentity();
      } catch {
        clearTimeout(slowTimer);
        if (active) setState({ kind: "blocked" });
        return;
      }
      if (!active || !slot.current) return;
      clearTimeout(slowTimer);
      google.initialize({
        client_id: challenge.client_id,
        nonce: challenge.nonce,
        ux_mode: "popup",
        callback: (response) => void send(challenge, response.credential),
      });
      slot.current.replaceChildren();
      google.renderButton(slot.current, {
        type: "standard",
        theme: "outline",
        size: "large",
        text: "continue_with",
        shape: "rectangular",
        locale,
        width: Math.min(400, Math.max(200, slot.current.offsetWidth || 320)),
      });
      setState({ kind: "ready" });
    }

    void start();
    return () => {
      active = false;
      abort.abort();
      clearTimeout(slowTimer);
    };
  }, [offered, locale, purpose, attempt]);

  if (!offered || state.kind === "off") return null;
  function retry() {
    setState({ kind: "starting" });
    setAttempt((count) => count + 1);
  }
  const retryButton = (
    <Button type="button" variant="secondary" onClick={retry}>
      {t("google_retry")}
    </Button>
  );
  return (
    <div className="flex flex-col gap-2" data-testid="google-sign-in">
      {purpose === "sign_in" && registrationNotice && state.kind !== "blocked" && (
        <p className="type-body-sm text-ink-muted">{t("google_registration_notice")}</p>
      )}
      <div ref={slot} className="min-h-10" hidden={state.kind === "blocked" || state.kind === "problem"} />
      <div role="status" className="type-body-sm text-ink-muted">
        {state.kind === "sending" && t("google_sending")}
        {state.kind === "slow" && t("google_slow")}
      </div>
      {state.kind === "slow" && retryButton}
      {state.kind === "problem" && (
        <>
          <ProblemMessage problem={state.problem} />
          {retryButton}
        </>
      )}
      {(state.kind === "blocked" || embedded) && (
        <p className="type-body-sm">
          {t.rich("google_blocked", {
            link: (chunks) => (
              <a href={typeof window === "undefined" ? undefined : window.location.href} target="_blank" rel="noopener noreferrer">
                {chunks}
              </a>
            ),
          })}
        </p>
      )}
      {withDivider && (
        <p className="type-label flex items-center gap-3 text-ink-muted uppercase before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
          {t("or")}
        </p>
      )}
    </div>
  );
}
