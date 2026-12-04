import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { SignUpForm } from "@/components/auth/SignUpForm";
import styles from "@/components/auth/auth.module.css";
import { Link } from "@/i18n/navigation";
import { safeNextPath } from "@/lib/next-path";

interface SignUpPageProps {
  searchParams: Promise<{ next?: string | string[] }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth");
  return { title: t("sign_up_title") };
}

export default async function SignUpPage({ searchParams }: SignUpPageProps) {
  const t = await getTranslations("auth");
  const nextPath = safeNextPath((await searchParams).next);
  return (
    <div className={styles.page}>
      <h1 className="type-h1">{t("sign_up_title")}</h1>
      <SignUpForm nextPath={nextPath} />
      <p>
        {t.rich("have_account", {
          link: (chunks) => <Link href={{ pathname: "/sign-in", query: { next: nextPath } }}>{chunks}</Link>,
        })}
      </p>
    </div>
  );
}
