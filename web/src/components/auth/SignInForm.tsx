"use client";

import { useTranslations } from "next-intl";
import type { FormEvent } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { TextField } from "@/components/form/TextField";
import formStyles from "@/components/form/form.module.css";
import { signIn } from "@/lib/api/listing-browser";
import styles from "./auth.module.css";
import { useAuthSubmit } from "./useAuthSubmit";

export function SignInForm({ nextPath }: { nextPath: string }) {
  const t = useTranslations("auth");
  const { submit, pending, problem, fieldError } = useAuthSubmit(nextPath);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void submit(() =>
      signIn({ email: String(form.get("email")), password: String(form.get("password")) }),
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
        label={t("password")}
        name="password"
        type="password"
        autoComplete="current-password"
        required
        maxLength={256}
        error={fieldError("password")}
      />
      <button type="submit" className={formStyles.primaryButton} disabled={pending}>
        {pending ? t("submitting") : t("sign_in_submit")}
      </button>
    </form>
  );
}
