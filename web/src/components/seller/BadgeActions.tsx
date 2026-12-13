"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";
import { useUnsavedChanges } from "@/components/announcements/AnnouncementsProvider";
import { usePreciseDate } from "@/components/badges/HistoryCoverage";
import { Foreign, Ltr } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useFormats } from "@/i18n/format";
import { chooseBadgeAction } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { ActionSourceValue, BadgeActionChoice, BadgeActionOut } from "@/lib/api/types";
import { DOCUMENT_RULES } from "@/lib/file-rules";
import { DocumentConsent } from "./DocumentConsent";
import { FileButton } from "./FileButton";
import { SellerSection } from "./SellerSection";

const SERVICE_CHOICES = ["serviced_without_records", "stored_unused", "missed_service"] as const;

type Choose = (action: BadgeActionOut, choice: BadgeActionChoice) => Promise<void>;

interface ActionProps {
  action: BadgeActionOut;
  busy: boolean;
  choose: Choose;
  onFiles: (files: File[]) => void;
}

function useGroupNames(action: BadgeActionOut): string {
  const t = useTranslations("badges.groups");
  const formats = useFormats();
  return formats.list(action.affected_groups.filter((group) => group !== "car").map((group) => t(group.split(".")[1])));
}

/** What the action is about: its reason, the conflicting values, the missing dates and the
 * documents that would answer it. */
function ActionFacts({ action }: { action: BadgeActionOut }) {
  const t = useTranslations();
  const formats = useFormats();
  const preciseDate = usePreciseDate();
  const groups = useGroupNames(action);
  const reasonKey = `seller.actions.reasons.${action.reason_code}`;

  function sourceName({ source, document_type }: ActionSourceValue): string {
    return document_type ? t(`document_types.${document_type}`) : t(`seller.actions.sources.${source}`);
  }
  function fieldName(field: string): string {
    if (field === "seller.licence_colour_mismatch") return t("fact_names.colour");
    if (field === "seller.licence_ownership_date_mismatch") return t("fact_names.ownership_date");
    return t.has(`fact_names.${field}`) ? t(`fact_names.${field}`) : field;
  }
  // The field's name carries any unit, as "Mileage (km)" does.
  function fieldValue({ value }: ActionSourceValue): ReactNode {
    return typeof value === "number" ? <Ltr>{formats.number(value)}</Ltr> : <Foreign>{value}</Foreign>;
  }

  return (
    <>
      <p>{t.has(reasonKey) ? t(reasonKey) : t(`seller.actions.kinds.${action.kind}`, { groups })}</p>
      {action.source_values.length > 0 && (
        <ul className="type-body-sm flex flex-col gap-0.5" data-source-values>
          {action.source_values.map((entry, index) => (
            <li key={index}>
              {t.rich("seller.actions.source_value", {
                field: fieldName(entry.field),
                source: sourceName(entry),
                value: () => fieldValue(entry),
              })}
            </li>
          ))}
        </ul>
      )}
      {action.missing.length > 0 && (
        <p className="type-body-sm">
          {t("seller.actions.missing_periods", {
            ranges: formats.list(
              action.missing.map(({ start, end }) =>
                t("badges.date_range", { from: preciseDate(start.date, start.precision), to: preciseDate(end.date, end.precision) }),
              ),
            ),
          })}
        </p>
      )}
      {action.document_types.length > 0 && (
        <p className="type-body-sm">
          {t("seller.actions.accepted", {
            types: formats.alternatives(action.document_types.map((type) => t(`document_types.${type}`))),
          })}
        </p>
      )}
    </>
  );
}

/** The exact gain a successful recheck would bring; nothing is credited before it. */
function ActionBenefit({ action }: { action: BadgeActionOut }) {
  const t = useTranslations();
  const groups = useGroupNames(action);
  // A single item, such as the licence, completes only part of its group, so it names itself.
  const benefitKey = `seller.actions.benefits.${action.reason_code}`;
  if (action.consequence === "seller_red") return null;
  return (
    <p className="type-body-sm font-semibold" data-benefit>
      {t.has(benefitKey) ? t(benefitKey) : groups ? t("seller.actions.benefit_groups", { groups }) : null}
      {action.affected_groups.includes("car") ? ` ${t("seller.actions.benefit_car")}` : null}
    </p>
  );
}

/** 051c: after 24 months without a routine visit, the seller's explicit account of the gap.
 * Only a confirmed missed service becomes a buyer-visible finding. */
function ServiceGapChoices({ action, busy, choose }: Omit<ActionProps, "onFiles">) {
  const t = useTranslations("seller.actions");
  const name = useId();
  const [picked, setPicked] = useState<BadgeActionChoice | null>(null);
  useUnsavedChanges(picked !== null);
  const offered = SERVICE_CHOICES.filter((choice) => action.allowed_choices.includes(choice));
  if (offered.length === 0) return null;
  return (
    <fieldset className="flex flex-col gap-2" data-service-choices>
      <legend className="font-semibold">{t("service_legend")}</legend>
      {offered.map((choice) => (
        <label key={choice} className="flex min-h-11 cursor-pointer items-center gap-3">
          <input
            type="radio"
            name={name}
            value={choice}
            className="size-5 accent-ink"
            checked={picked === choice}
            onChange={() => setPicked(choice)}
          />
          {t(`choices.${choice}`)}
        </label>
      ))}
      <p className="type-body-sm text-ink-muted">{t("choice_note")}</p>
      {picked === "missed_service" && <p className="type-body-sm text-seller" role="status">{t("missed_service_warning")}</p>}
      <div>
        <Button type="button" variant="secondary" disabled={busy || !picked} onClick={() => picked && choose(action, picked)}>
          {t("confirm")}
        </Button>
      </div>
    </fieldset>
  );
}

/** 051c: a non-blocking conflict the seller may proceed with, after seeing the red result. The
 * acknowledgement belongs to this evaluation only and starts unticked on every new one. */
function ConflictAcknowledgement({ action, busy, choose }: Omit<ActionProps, "onFiles">) {
  const t = useTranslations("seller.actions");
  const [understood, setUnderstood] = useState(false);
  if (action.blocking || !action.allowed_choices.includes("acknowledge_conflict")) return null;
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-2" data-acknowledge>
      <p className="type-body-sm text-flag">{t("conflict_preview")}</p>
      <label className="flex min-h-11 cursor-pointer items-center gap-3">
        <input
          type="checkbox"
          className="size-5 accent-ink"
          checked={understood}
          onChange={(event) => setUnderstood(event.target.checked)}
        />
        {t("acknowledge_check")}
      </label>
      <div>
        <Button
          type="button"
          variant="destructive"
          disabled={busy || !understood}
          onClick={() => choose(action, "acknowledge_conflict")}
        >
          {t("acknowledge")}
        </Button>
      </div>
    </div>
  );
}

function OpenAction({ action, busy, choose, onFiles }: ActionProps) {
  const t = useTranslations("seller.actions");
  return (
    <li data-action={action.id} data-kind={action.kind}>
      <Card className="gap-2 border-line-strong px-4 py-3">
        <ActionFacts action={action} />
        {action.kind === "seller_conflict" && <p className="type-body-sm">{t("correct")}</p>}
        {action.blocking && <p className="type-body-sm font-semibold text-flag">{t("blocking")}</p>}
        <ActionBenefit action={action} />
        <div className="flex flex-wrap items-center gap-2">
          {action.document_types.length > 0 && (
            <FileButton label={t("upload")} rules={DOCUMENT_RULES} onFiles={onFiles} disabled={busy} />
          )}
          {action.allowed_choices.includes("dismiss") && (
            <Button type="button" variant="outline" disabled={busy} onClick={() => choose(action, "dismiss")}>
              {t("dont_have")}
            </Button>
          )}
        </div>
        {action.kind === "service_gap" && <ServiceGapChoices action={action} busy={busy} choose={choose} />}
        {action.kind === "seller_conflict" && <ConflictAcknowledgement action={action} busy={busy} choose={choose} />}
      </Card>
    </li>
  );
}

function RecordedAction({ action, busy, choose }: Omit<ActionProps, "onFiles">) {
  const t = useTranslations("seller.actions");
  return (
    <li data-action={action.id} data-dismissed={action.dismissed || undefined}>
      <Card className="flex-row flex-wrap items-center justify-between gap-2 border-line px-4 py-2.5 text-ink-muted">
        <div className="flex min-w-0 flex-col gap-1">
          <ActionFacts action={action} />
          {action.response && <p>{t(`choices.${action.response}`)}</p>}
        </div>
        {action.allowed_choices.includes("reopen") && (
          <Button type="button" variant="outline" disabled={busy} onClick={() => choose(action, "reopen")}>
            {t("reopen")}
          </Button>
        )}
      </Card>
    </li>
  );
}

interface BadgeActionsProps {
  listingId: string;
  revision: number;
  actions: BadgeActionOut[];
  onFiles: (files: File[]) => void;
  reload: () => Promise<void>;
}

/** L-5 to L-7, C-13, C-22, 051c: one private list of what would improve either badge or the
 * mileage, each with its dates, evidence and gain. A choice is bound to the evaluation the
 * seller saw: a stale one refreshes the preview and asks again. */
export function BadgeActions({ listingId, revision, actions, onFiles, reload }: BadgeActionsProps) {
  const t = useTranslations("seller.actions");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<"stale" | "failed" | null>(null);
  if (actions.length === 0) return null;
  const open = actions.filter((action) => action.prompt && !action.dismissed && !action.response);
  const dismissed = actions.filter((action) => action.dismissed);
  const answered = actions.filter((action) => action.response);
  const quiet = actions.filter((action) => !action.prompt && !action.dismissed && !action.response);

  async function choose(action: BadgeActionOut, choice: BadgeActionChoice): Promise<void> {
    setBusy(true);
    setNotice(null);
    try {
      const confirm = choice === "missed_service" || choice === "acknowledge_conflict";
      await chooseBadgeAction(listingId, action.id, { evaluation_revision: revision, choice, ...(confirm && { confirmed: true }) });
      await reload();
    } catch (error) {
      const stale = problemOf(error).code === "stale_badge_action";
      setNotice(stale ? "stale" : "failed");
      if (stale) await reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <SellerSection headingId="badge-actions-heading" heading={t("heading")}>
      <p className="type-body-sm text-ink-muted">{t("intro")}</p>
      {notice && (
        <p role="alert" className="type-body-sm font-semibold text-flag" data-action-notice={notice}>
          {t(notice)}
        </p>
      )}
      {quiet.map((action) => (
        <div key={action.id} className="type-body-sm text-ink-muted">
          <ActionFacts action={action} />
        </div>
      ))}
      {open.length > 0 && (
        <ul className="flex flex-col gap-2">
          {open.map((action) => (
            // A new evaluation starts every choice afresh: nothing ticked carries over.
            <OpenAction key={`${action.id}:${revision}`} action={action} busy={busy} choose={choose} onFiles={onFiles} />
          ))}
        </ul>
      )}
      {answered.length > 0 && (
        <ul className="flex flex-col gap-2">
          {answered.map((action) => (
            <RecordedAction key={action.id} action={action} busy={busy} choose={choose} />
          ))}
        </ul>
      )}
      {dismissed.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="dismissed-actions-heading">
          <h3 id="dismissed-actions-heading" className="font-semibold">{t("dismissed_heading")}</h3>
          <p className="type-body-sm text-ink-muted">{t("dismissed_note")}</p>
          <ul className="flex flex-col gap-2">
            {dismissed.map((action) => (
              <RecordedAction key={`${action.id}:${revision}`} action={action} busy={busy} choose={choose} />
            ))}
          </ul>
        </section>
      )}
      <DocumentConsent />
    </SellerSection>
  );
}
