"use client";

import { useLocale, useTranslations } from "next-intl";
import type { FormEvent } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { TextField } from "@/components/form/TextField";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { signUp } from "@/lib/api/listing-browser";
import { useAuthSubmit, useFinishSignIn } from "./useAuthSubmit";

/** W-5: email, display name and password; the page's locale becomes the account's language.
 * The limits mirror the server's (NF-28), which still has the last word. `noticeId` names the
 * page's confirmation-email notice, which the email field is described by (N-6). */
export function SignUpForm({ nextPath, noticeId }: { nextPath: string; noticeId: string }) {
  const t = useTranslations("auth");
  const locale = useLocale();
  const { submit, pending, problem, fieldError } = useAuthSubmit(useFinishSignIn(nextPath));

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void submit(() =>
      signUp({
        email: String(form.get("email")),
        display_name: String(form.get("display_name")),
        password: String(form.get("password")),
        locale,
      }),
    );
  }

  return (
    <Card className="p-6">
      <form className="flex flex-col gap-4" onSubmit={onSubmit}>
        {problem && <ProblemMessage problem={problem} />}
        <TextField
          label={t("email")}
          describedBy={noticeId}
          name="email"
          type="email"
          autoComplete="email"
          required
          maxLength={254}
          error={fieldError("email")}
        />
        <TextField
          label={t("display_name")}
          hint={t("display_name_hint")}
          name="display_name"
          autoComplete="nickname"
          required
          minLength={2}
          maxLength={40}
          error={fieldError("display_name")}
        />
        <TextField
          label={t("password")}
          hint={t("password_hint")}
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          maxLength={256}
          error={fieldError("password")}
        />
        <Button type="submit" disabled={pending}>
          {pending ? t("submitting") : t("sign_up_submit")}
        </Button>
      </form>
    </Card>
  );
}
