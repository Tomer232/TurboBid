"use client";

import { useLocale, useTranslations } from "next-intl";
import type { FormEvent } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { TextField } from "@/components/form/TextField";
import formStyles from "@/components/form/form.module.css";
import { signUp } from "@/lib/api/listing-browser";
import styles from "./auth.module.css";
import { useAuthSubmit } from "./useAuthSubmit";

/** W-5: email, display name and password; the page's locale becomes the account's language.
 * The limits mirror the server's (NF-28), which still has the last word. */
export function SignUpForm({ nextPath }: { nextPath: string }) {
  const t = useTranslations("auth");
  const locale = useLocale();
  const { submit, pending, problem, fieldError } = useAuthSubmit(nextPath);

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
    <form className={styles.form} onSubmit={onSubmit}>
      {problem && <ProblemMessage problem={problem} />}
      <TextField
        label={t("email")}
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
      <button type="submit" className={formStyles.primaryButton} disabled={pending}>
        {pending ? t("submitting") : t("sign_up_submit")}
      </button>
    </form>
  );
}
