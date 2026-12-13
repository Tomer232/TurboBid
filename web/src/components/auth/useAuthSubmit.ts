"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useSession } from "@/components/session/SessionProvider";
import { useRouter } from "@/i18n/navigation";
import { problemOf } from "@/lib/api/request";
import type { Problem, UserOut } from "@/lib/api/types";
import { pendingReturn } from "@/lib/return-intent";

/** Where a successful sign-in goes. A plain sign-in returns to `nextPath` in the account's
 * language (I-2.a). A sign-in that started from a protected action returns to that action in
 * the language it started in (056 Demo B, AUTH-2), without changing the account's language. */
export function useFinishSignIn(nextPath: string): (user: UserOut) => void {
  const router = useRouter();
  const { setUser } = useSession();
  return (user: UserOut) => {
    setUser(user);
    const waiting = pendingReturn();
    if (waiting) router.replace(waiting.destination, { locale: waiting.locale });
    else router.replace(nextPath, { locale: user.locale });
  };
}

/** Sends a sign-up or sign-in and hands the user to `onSignedIn`. A 422 is kept so each field
 * can show its own message (UI-5). */
export function useAuthSubmit(onSignedIn: (user: UserOut) => void) {
  const fieldErrors = useTranslations("field_errors");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(send: () => Promise<UserOut>): Promise<void> {
    setPending(true);
    setProblem(null);
    try {
      onSignedIn(await send());
    } catch (error) {
      setProblem(problemOf(error));
      setPending(false);
    }
  }

  function fieldError(field: string): string | undefined {
    const message = problem?.errors?.find((error) => error.field === field)?.message;
    if (message === undefined) return undefined;
    return fieldErrors.has(message) ? fieldErrors(message) : fieldErrors("invalid");
  }

  return { submit, pending, problem, fieldError };
}
