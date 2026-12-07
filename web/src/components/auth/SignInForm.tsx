"use client";

import { useTranslations } from "next-intl";
import type { FormEvent } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { TextField } from "@/components/form/TextField";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { signIn } from "@/lib/api/listing-browser";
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
    <Card className="p-6">
      <form className="flex flex-col gap-4" onSubmit={onSubmit}>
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
        <Button type="submit" disabled={pending}>
          {pending ? t("submitting") : t("sign_in_submit")}
        </Button>
      </form>
    </Card>
  );
}
