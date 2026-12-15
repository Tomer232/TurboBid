import { useTranslations } from "next-intl";
import { CoverPhoto } from "@/components/card/CoverPhoto";
import type { TurnView } from "@/components/conversation/turn-views";
import { Foreign, Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { RoutingDecision } from "@/lib/references/route-turn";

interface ReferenceChoiceProps {
  decision: RoutingDecision;
  /** The view the turn was sent from, which names the cars offered. */
  view: TurnView;
  onChoose: (listingId: string) => void;
}

/** 065H: the buyer's words fit several shown cars, none, or one whose colour is in doubt. They
 * choose one here, by the card's own cover when it has one; nothing about the car was sent
 * before they do. */
export function ReferenceChoice({ decision, view, onChoose }: ReferenceChoiceProps) {
  const t = useTranslations("references");
  const formats = useFormats();
  const reason = decision.clarification?.reason ?? "no_target";
  const cars = decision.listingIds.flatMap((listingId) => {
    const shown = view.visible.occurrences.find((occurrence) => occurrence.listingId === listingId);
    return shown ? [shown] : [];
  });

  return (
    <div className="flex flex-col gap-2">
      <p role="status">{t(reason)}</p>
      {cars.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label={t("choices")}>
          {cars.map((car) => (
            <li key={car.listingId}>
              <button
                type="button"
                className="type-body-sm flex items-center gap-2 rounded-sm border border-line px-2 py-1 text-start hover:bg-surface-3"
                onClick={() => onChoose(car.listingId)}
              >
                {car.coverUrl && (
                  <span className="relative h-8 w-12 shrink-0 overflow-hidden rounded-sm">
                    <CoverPhoto path={car.coverUrl} sizes="48px" className="object-cover" />
                  </span>
                )}
                <span>
                  <Foreign>{car.name}</Foreign>
                  {car.year !== null && <span> · {car.year}</span>}
                  <span> · <Ltr>{formats.price(car.price)}</Ltr></span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
