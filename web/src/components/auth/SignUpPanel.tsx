"use client";

import { GoogleButton } from "./GoogleButton";
import { SignUpForm } from "./SignUpForm";
import { useFinishSignIn } from "./useAuthSubmit";

/** 056 Demo B: Continue with Google above the sign-up form. A new Google user gets an account
 * in the page's language; a returning one is simply signed in. */
export function SignUpPanel({ nextPath }: { nextPath: string }) {
  const finish = useFinishSignIn(nextPath);
  return (
    <>
      <GoogleButton onSignedIn={finish} withDivider />
      <SignUpForm nextPath={nextPath} />
    </>
  );
}
