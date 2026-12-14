"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { GoogleButton } from "./GoogleButton";
import { SignUpForm } from "./SignUpForm";
import { useFinishSignIn } from "./useAuthSubmit";

/** 056 Demo B, N-6: the confirmation-email notice first, then Continue with Google, then the
 * sign-up form. A new Google user gets an account in the page's language; a returning one is
 * simply signed in. The notice stays when Google is off or fails, since email still sends it,
 * and the email field is described by it, so neither option repeats it. */
export function SignUpPanel({ nextPath }: { nextPath: string }) {
  const t = useTranslations("auth");
  const finish = useFinishSignIn(nextPath);
  const noticeId = useId();
  return (
    <>
      <p id={noticeId} className="type-body-sm text-ink-muted">
        {t("sign_up_notice")}
      </p>
      <GoogleButton onSignedIn={finish} withDivider registrationNotice={false} />
      <SignUpForm nextPath={nextPath} noticeId={noticeId} />
    </>
  );
}
