"use client";

import { useTranslations } from "next-intl";
import type { DragEvent } from "react";
import { ReturnLink } from "@/components/auth/ReturnLink";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { RegistryCarCard } from "@/components/sell/RegistryCarCard";
import { DraftCardSection } from "@/components/draft-preview/DraftCardSection";
import { ChatLineItem, TurboBidLine } from "@/components/sell-chat/ChatLines";
import { useRevealNewest } from "@/components/sell-chat/useRevealNewest";
import { DraftUploads } from "@/components/sell-uploads/DraftUploads";
import { STANDALONE_LINK } from "@/components/seller/standalone-link";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import { useFormats } from "@/i18n/format";
import { Link } from "@/i18n/navigation";
import type { ListingDestinationOut } from "@/lib/api/types";
import { isPersonalImport } from "@/lib/car";
import { cn } from "@/lib/utils";
import { DeleteDraft } from "./DeleteDraft";
import type { IntakeEntry, IntakeLine, SaveState } from "./seller-intake";
import type { SellerIntakeConversation } from "./useSellerIntake";

// Each line of the log comes into view below the sticky desktop header (77px), as in the sell chat.
const CLEAR_OF_HEADER = "[&>li]:scroll-mt-4 md:[&>li]:scroll-mt-24";

// After sign-in the sell view opens again on the home page and carries on with this tab's car.
const SELL_AGAIN = "/?sell=1";

const EDITABLE = new Set(["draft", "check_failed"]);

function destinationPath({ id, status }: ListingDestinationOut): string {
  return EDITABLE.has(status) ? `/sell/${id}` : `/listings/${id}`;
}

/** A term taken from the seller's words, read back so a wrong reading is caught at once. */
function ValueLine({ line }: { line: Extract<IntakeLine, { kind: "value" }> }) {
  const t = useTranslations();
  const formats = useFormats();
  const { field, value } = line;
  if (field === "duration") return <p>{t("seller_intake.value.duration", { duration: t(`sell.durations.${value}`) })}</p>;
  if (field === "mileage") return <p>{t.rich("seller_intake.value.mileage", { km: formats.number(Number(value)), ...BIDI_TAGS })}</p>;
  return <p>{t.rich(`seller_intake.value.${field}`, { amount: formats.price(Number(value)), ...BIDI_TAGS })}</p>;
}

/** B3: the km the draft starts from, with the annual test they were read at. */
function RegistryMileageLine({ line }: { line: Extract<IntakeLine, { kind: "registry_mileage" }> }) {
  const t = useTranslations("seller_intake");
  const formats = useFormats();
  const km = formats.number(line.km);
  if (!line.date) return <p>{t.rich("value.mileage", { km, ...BIDI_TAGS })}</p>;
  return <p>{t.rich("registry_mileage", { km, date: formats.date(line.date), ...BIDI_TAGS })}</p>;
}

function IntakeLineItem({ entry, previewPlate, destination }: {
  entry: IntakeEntry;
  previewPlate: string | null;
  destination: ListingDestinationOut | null;
}) {
  const t = useTranslations("seller_intake");
  const card = useTranslations("draft_card");
  switch (entry.kind) {
    case "seller":
      return <ChatLineItem entry={{ kind: "message", text: entry.text, id: entry.id }} />;
    case "ask":
      return <TurboBidLine><p>{t(`ask_${entry.topic}`)}</p></TurboBidLine>;
    case "car":
      return (
        <TurboBidLine>
          {entry.plate === previewPlate || isPersonalImport(entry.car) ? null : <RegistryCarCard car={entry.car} />}
        </TurboBidLine>
      );
    case "value":
      return <TurboBidLine><ValueLine line={entry} /></TurboBidLine>;
    case "registry_mileage":
      return <TurboBidLine><RegistryMileageLine line={entry} /></TurboBidLine>;
    case "problem":
      return <TurboBidLine><ProblemMessage problem={entry.problem} /></TurboBidLine>;
    case "unsupported":
      return (
        <TurboBidLine>
          <p>{card(`unsupported.${entry.reason}`, { claim: card(`claim.${entry.claim}`) })}</p>
        </TurboBidLine>
      );
    case "destination": {
      const current = destination?.id === entry.destination.id ? destination : entry.destination;
      return (
        <TurboBidLine>
          <p>{card(`state.${current.status}`)}</p>
          <p><Link href={destinationPath(current)} className={STANDALONE_LINK}>{t("open_destination")}</Link></p>
        </TurboBidLine>
      );
    }
    case "sign_in":
      return (
        <TurboBidLine>
          <p role="status">
            {t.rich("sign_in", { link: (chunks) => <ReturnLink intent={null} next={SELL_AGAIN}>{chunks}</ReturnLink> })}
          </p>
        </TurboBidLine>
      );
    case "writes_off":
      return (
        <TurboBidLine>
          <p>{t("writes_off")}</p>
          <p><Link href="/sell" className={STANDALONE_LINK}>{t("sell_form")}</Link></p>
        </TurboBidLine>
      );
  }
}

/** Whether the private draft is saved, with a retry when it could not be. */
function SaveStatus({ save, onRetry }: { save: SaveState; onRetry: () => void }) {
  const t = useTranslations("seller_intake");
  if (save === "saving" || save === "saved") return <p role="status" className="type-body-sm text-ink-muted">{t(save)}</p>;
  if (save !== "failed") return null;
  return (
    <p role="alert" className="type-body-sm flex flex-wrap items-center gap-2">
      {t("save_failed")}
      <Button type="button" variant="secondary" size="sm" onClick={onRetry}>{t("retry")}</Button>
    </p>
  );
}


interface SellerIntakeViewProps {
  intake: SellerIntakeConversation;
  onBack: () => void;
}

/** 065B: the seller conversation, in place of the browsing view. It keeps the sell chat's
 * heading, log and lines; the home bar below it is where the seller types. */
export function SellerIntakeView({ intake, onBack }: SellerIntakeViewProps) {
  const t = useTranslations();
  const { logRef, endRef } = useRevealNewest(intake.entries.length);
  const { uploads, uploadQueue } = intake;
  // 065D: files dropped on the conversation go into the same queue as the bar's attach button.
  const dropFiles = uploadQueue
    ? {
        onDragOver: (event: DragEvent) => event.preventDefault(),
        onDrop: (event: DragEvent) => {
          event.preventDefault();
          intake.addFiles([...event.dataTransfer.files]);
        },
      }
    : {};
  return (
    <div className="flex flex-col gap-6" {...dropFiles}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="type-h1">{t("sell_chat.heading")}</h1>
        <Button type="button" variant="quiet" size="inline" className="ms-auto min-h-11" onClick={onBack}>
          {t("find.back")}
        </Button>
      </div>
      <div role="log" aria-label={t("sell_chat.log_label")}>
        <ol ref={logRef} className={cn("flex flex-col gap-4", CLEAR_OF_HEADER)}>
          {intake.entries.map((entry) => (
            <IntakeLineItem key={entry.id} entry={entry} previewPlate={intake.intakeId ? intake.plate : null} destination={intake.destination} />
          ))}
        </ol>
      </div>
      {uploads && uploadQueue && <DraftUploads uploads={uploads} queue={uploadQueue} />}
      <DraftCardSection intake={intake} />
      <SaveStatus save={intake.save} onRetry={intake.retrySave} />
      {intake.canDeleteDraft && <DeleteDraft onDelete={intake.deleteDraft} />}
      <div ref={endRef} aria-hidden="true" />
    </div>
  );
}
