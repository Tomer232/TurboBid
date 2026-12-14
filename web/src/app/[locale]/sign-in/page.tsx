import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AuthPage } from "@/components/auth/AuthPage";
import { SignInPanel } from "@/components/auth/SignInPanel";
import { Link } from "@/i18n/navigation";
import { safeNextPath } from "@/lib/next-path";

interface SignInPageProps {
  searchParams: Promise<{ next?: string | string[] }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth");
  return { title: t("sign_in_title") };
}

export default async function SignInPage({ searchParams }: SignInPageProps) {
  const t = await getTranslations("auth");
  const nextPath = safeNextPath((await searchParams).next);
  return (
    <AuthPage>
      <h1 className="type-h1">{t("sign_in_title")}</h1>
      <SignInPanel nextPath={nextPath} />
      <p>
        {t.rich("no_account", {
          link: (chunks) => <Link href={{ pathname: "/sign-up", query: { next: nextPath } }}>{chunks}</Link>,
        })}
      </p>
    </AuthPage>
  );
}
