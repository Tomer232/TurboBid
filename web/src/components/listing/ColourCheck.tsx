import { useTranslations } from "next-intl";
import { photoSource } from "@/lib/api/listing-browser";
import type { ColourCheck as ColourEvidence, ColourSource, PhotoRef } from "@/lib/api/types";

const SOURCES: ColourSource[] = ["photos", "licence", "registry"];

interface ColourCheckProps {
  check: ColourEvidence | null | undefined;
  photos: PhotoRef[];
}

export function ColourCheck({ check, photos }: ColourCheckProps) {
  const t = useTranslations("colour_check");
  if (!check) return null;

  const conflicts = check.pairs.filter(({ result }) => result === "conflict");
  const photoReferences = photos.flatMap((photo, index) =>
    check.photos.photo_ids.includes(photo.id) ? [{ ...photo, number: index + 1 }] : [],
  );
  const hasLabels = SOURCES.every((source) => check[source].label);

  return (
    <section aria-label={t("heading")} className="mt-4 grid gap-2 rounded-md border border-line-strong p-4">
      <h2 className="type-label font-semibold">{t("heading")}</h2>
      <p className="font-semibold" role="status">{t(`status.${check.status}`)}</p>
      <dl className="grid gap-2 text-sm sm:grid-cols-3">
        {SOURCES.map((source) => (
          <div key={source}>
            <dt className="font-medium">{t(`sources.${source}`)}</dt>
            <dd dir="auto" className="wrap-anywhere">{check[source].label ?? t("missing_label")}</dd>
            {source === "photos" && photoReferences.length > 0 && (
              <dd className="flex flex-wrap gap-x-2">
                {photoReferences.map(({ id, url, number }) => (
                  <a key={id} href={photoSource(url)} className="underline">{t("photo_link", { number })}</a>
                ))}
              </dd>
            )}
          </div>
        ))}
      </dl>
      {check.photo_outcome !== "usable" && <p>{t(`photo.${check.photo_outcome}`)}</p>}
      {check.status === "incomplete" && check.photo_outcome === "usable" && hasLabels && (
        <p>{t("uncertain_pair")}</p>
      )}
      {check.status === "clear" && <p>{t("all_compatible")}</p>}
      {conflicts.length > 0 && (
        <ul className="grid gap-1">
          {conflicts.map(({ sources: [left, right] }) => (
            <li key={`${left}-${right}`}>
              {t("conflict", {
                left: t(`sources.${left}`), leftLabel: check[left].label ?? "",
                right: t(`sources.${right}`), rightLabel: check[right].label ?? "",
              })}
            </li>
          ))}
        </ul>
      )}
      {check.official_colour_change && <p>{t("official_change")}</p>}
    </section>
  );
}
