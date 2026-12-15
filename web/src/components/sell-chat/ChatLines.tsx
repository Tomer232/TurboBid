"use client";

import { useTranslations } from "next-intl";
import Image from "next/image";
import type { ReactNode } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { ModelStatsPanel } from "@/components/listing/ModelStatsPanel";
import { MileageEvidenceWarning } from "@/components/sell/MileageEvidenceWarning";
import { RegistryCarCard } from "@/components/sell/RegistryCarCard";
import { STANDALONE_LINK } from "@/components/seller/standalone-link";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import { Link } from "@/i18n/navigation";
import type { CarCard, ModelStatsOut, PersonalImportCard } from "@/lib/api/types";
import { isPersonalImport, registryHasNoMileage } from "@/lib/car";
import { OwnListing } from "./OwnListing";
import type { ChatEntry, ChatLine } from "./useSellChat";

type TurnLine = Extract<ChatLine, { kind: "turn" }>;

/** A line the seller sent, at the end of the row, on a quiet fill. */
function SellerLine({ children }: { children: ReactNode }) {
  const t = useTranslations("sell_chat");
  return (
    <li className="flex justify-end">
      <div className="max-w-[80%] rounded-[10px] rounded-ee-[2px] bg-surface-3 px-3.5 py-2.5 font-semibold">
        <span className="sr-only">{t("you")} </span>
        {children}
      </div>
    </li>
  );
}

/** A line from TurboBid, at the start of the row. */
export function TurboBidLine({ children }: { children: ReactNode }) {
  const t = useTranslations("sell_chat");
  return (
    // The agent's lines stand on its lilac rule.
    <li className="flex flex-col gap-3 border-s-3 border-agent ps-4">
      <span className="sr-only">{t("turbobid")}</span>
      {children}
    </li>
  );
}

/** SW-6: the registry's card the sell form shows, with the form's warning for a car never
 * tested, or the registry's last-test reading when it has one. */
function CarFound({ car, plate, stats }: { car: CarCard | PersonalImportCard; plate: string; stats: ModelStatsOut | null | undefined }) {
  const t = useTranslations();
  const formats = useFormats();
  if (isPersonalImport(car)) return <p>{t.rich("sell.personal_import", { plate, ...BIDI_TAGS })}</p>;
  return (
    <>
      <p>{t("sell.found")}</p>
      <RegistryCarCard car={car} />
      {registryHasNoMileage(car) ? (
        <MileageEvidenceWarning />
      ) : (
        car.last_test_km != null &&
        car.last_test_date && (
          <p>
            {t.rich("sell_chat.registry_mileage", {
              date: formats.date(car.last_test_date),
              km: formats.number(car.last_test_km),
              ...BIDI_TAGS,
            })}
          </p>
        )
      )}
      <ModelStatsPanel car={car} stats={stats} />
    </>
  );
}

/** SW-6: what one turn's answer means for the seller, in the page's language. */
function TurnAnswer({ line }: { line: TurnLine }) {
  const t = useTranslations("sell_chat");
  const formats = useFormats();
  const { answer } = line;
  const missing = answer.missing.map((field) => t(`missing_fields.${field}`));
  return (
    <>
      {line.newListing && answer.listing && <OwnListing listing={answer.listing} draft={answer.draft} />}
      {line.newCar && answer.car && <CarFound car={answer.car} plate={answer.draft.plate ?? ""} stats={answer.model_stats} />}
      {answer.problems.map(({ field, code }) => (
        <ProblemMessage key={`${field}-${code}`} problem={{ status: 422, code, request_id: null }} />
      ))}
      {line.unchanged && <p>{t("unchanged")}</p>}
      {missing.length > 0 && (
        <p>
          {t("missing", { fields: formats.list(missing) })}
          {line.mentionReserve && <> {t("reserve")}</>}
        </p>
      )}
    </>
  );
}

/** One entry of the sell chat's log. */
export function ChatLineItem({ entry }: { entry: ChatEntry }) {
  const t = useTranslations();
  switch (entry.kind) {
    case "message":
      return (
        <SellerLine>
          <p dir="auto" className="foreign wrap-anywhere">
            {entry.text}
          </p>
        </SellerLine>
      );
    case "photo":
      return (
        <SellerLine>
          {/* SW-6: a thumbnail made in the browser from the chosen file; the photo is not kept. */}
          <Image
            className="h-24 w-auto rounded-sm object-cover"
            src={entry.url}
            alt={t("sell_chat.photo_alt")}
            width={128}
            height={96}
            unoptimized
          />
        </SellerLine>
      );
    case "duration":
      return (
        <SellerLine>
          <p>{t(`sell.durations.${entry.duration}`)}</p>
        </SellerLine>
      );
    case "plate_read":
      return (
        <TurboBidLine>
          <p>
            {entry.plate === null
              ? t("sell_chat.plate_not_read")
              : t.rich("sell_chat.plate_read", { plate: entry.plate, ...BIDI_TAGS })}
          </p>
        </TurboBidLine>
      );
    case "turn":
      return (
        <TurboBidLine>
          <TurnAnswer line={entry} />
        </TurboBidLine>
      );
    case "created":
      return (
        <TurboBidLine>
          <p>{t("sell_chat.created")}</p>
          <p>
            <Link href={`/sell/${entry.listingId}`} className={STANDALONE_LINK}>{t("sell_chat.open_draft")}</Link>
          </p>
        </TurboBidLine>
      );
    case "saved":
      return (
        <TurboBidLine>
          <p>{t("sell_chat.saved")}</p>
        </TurboBidLine>
      );
  }
}
