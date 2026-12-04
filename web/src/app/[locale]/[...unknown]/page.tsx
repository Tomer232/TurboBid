import { notFound } from "next/navigation";

/** Any path under a locale that no page matches gets the localized not-found page. */
export default function UnknownPage() {
  notFound();
}
