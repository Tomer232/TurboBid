import { useTranslations } from "next-intl";
import Image from "next/image";
import { cn } from "@/lib/utils";

// Ships with the app (public/brand). A model study for the brand, never a photo of a listed car.
const ARTWORK = "/brand/model-study-q3.webp";

interface ConceptArtworkProps {
  className?: string;
  /** Only the page's first artwork loads ahead of time. */
  preload?: boolean;
}

/** Photo Finish's vermilion model study, framed and captioned as concept artwork on every page
 * that shows it, so it is never read as a car on sale. */
export function ConceptArtwork({ className, preload = false }: ConceptArtworkProps) {
  const t = useTranslations("masthead");
  return (
    <figure className={cn("relative overflow-hidden bg-brand", className)}>
      <Image
        src={ARTWORK}
        alt={t("artwork_alt")}
        fill
        preload={preload}
        unoptimized
        sizes="(max-width: 1000px) 100vw, 60vw"
        className="object-cover object-[50%_60%]"
      />
      <span className="type-label absolute start-5 top-5 rounded-[2px] bg-ink px-2 py-1 text-surface-0 uppercase">
        {t("artwork_tag")}
      </span>
      <span aria-hidden="true" className="absolute end-4 top-4 size-6 border-e-[1.5px] border-t-[1.5px] border-surface-0/85" />
      <figcaption className="type-label absolute end-4.5 bottom-4.5 max-w-[calc(100%-36px)] bg-ink/85 px-2 py-1.5 text-surface-0 normal-case">
        {t("artwork_caption")}
      </figcaption>
    </figure>
  );
}
