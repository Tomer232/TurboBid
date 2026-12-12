"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { flushSync } from "react-dom";
import { useSession } from "@/components/session/SessionProvider";
import { useRouter } from "@/i18n/navigation";
import { problemOf } from "@/lib/api/request";
import type { Problem, UserOut } from "@/lib/api/types";

/** Sends a sign-up or sign-in, then moves the user back to `nextPath` in the account's
 * language (I-2.a). A 422 is kept so each field can show its own message (UI-5). */
export function useAuthSubmit(nextPath: string) {
  const router = useRouter();
  const { setUser } = useSession();
  const fieldErrors = useTranslations("field_errors");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(send: () => Promise<UserOut>): Promise<void> {
    setPending(true);
    setProblem(null);
    try {
      const user = await send();
      // A protected destination in another locale shares this provider. Commit the session
      // before its route guard can see the old signed-out state and redirect back here.
      flushSync(() => setUser(user));
      router.replace(nextPath, { locale: user.locale });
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
