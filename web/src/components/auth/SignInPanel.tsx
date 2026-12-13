"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useSession } from "@/components/session/SessionProvider";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { Problem, UserOut } from "@/lib/api/types";
import { GoogleButton } from "./GoogleButton";
import { SignInForm } from "./SignInForm";
import { useFinishSignIn } from "./useAuthSubmit";

/** 056 Demo B: Continue with Google above the email form. When Google's address belongs to an
 * account with a password, nothing is merged: the owner signs in with the password, and only
 * then may choose to link Google, or skip it. */
export function SignInPanel({ nextPath }: { nextPath: string }) {
  const t = useTranslations("auth");
  const finish = useFinishSignIn(nextPath);
  const { setUser } = useSession();
  const [linkNeeded, setLinkNeeded] = useState(false);
  const [linkingFor, setLinkingFor] = useState<UserOut | null>(null);

  function noteProblem(problem: Problem) {
    if (problem.code === "account_link_required") setLinkNeeded(true);
  }

  function afterPassword(user: UserOut) {
    if (!linkNeeded) {
      finish(user);
      return;
    }
    setUser(user);
    setLinkingFor(user);
  }

  if (linkingFor) {
    return (
      <Card className="flex flex-col gap-4 p-6">
        <h2 className="type-h2">{t("link_title")}</h2>
        <p>{t("link_text")}</p>
        <GoogleButton purpose="link" onSignedIn={finish} />
        <Button type="button" variant="secondary" onClick={() => finish(linkingFor)}>
          {t("link_skip")}
        </Button>
      </Card>
    );
  }
  return (
    <>
      <GoogleButton onSignedIn={finish} onProblem={noteProblem} withDivider />
      <SignInForm nextPath={nextPath} onSignedIn={afterPassword} />
    </>
  );
}
