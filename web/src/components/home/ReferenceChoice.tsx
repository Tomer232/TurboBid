import { useTranslations } from "next-intl";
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
 * choose one here; nothing about the car was sent before they do. */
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
                className="type-body-sm rounded-sm border border-line px-2 py-1 text-start hover:bg-surface-3"
                onClick={() => onChoose(car.listingId)}
              >
                <Foreign>{car.name}</Foreign>
                {car.year !== null && <span> · {car.year}</span>}
                <span> · <Ltr>{formats.price(car.price)}</Ltr></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
