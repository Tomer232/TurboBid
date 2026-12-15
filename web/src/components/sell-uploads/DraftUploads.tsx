"use client";

import { useTranslations } from "next-intl";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { FileButton } from "@/components/seller/FileButton";
import { FileRowBody, RowCard } from "@/components/seller/RowCard";
import { BIDI_TAGS, Foreign } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import { useFormats } from "@/i18n/format";
import { DOCUMENT_RULES } from "@/lib/file-rules";
import type { DraftFilePurpose } from "./draft-files-api";
import type { UploadEntry, UploadQueue, UploadSnapshot } from "./upload-queue";

const DESTINATIONS: DraftFilePurpose[] = ["gallery", "document", "odometer"];

interface DraftUploadsProps {
  uploads: UploadSnapshot;
  queue: UploadQueue;
}

/** 065D: the seller's files on their way into the draft. They come from the chat bar's attach
 * and camera buttons or a drop, never a second picker. Each row shows where the file is going,
 * its progress, and what the seller can do when it cannot go on by itself. */
export function DraftUploads({ uploads, queue }: DraftUploadsProps) {
  const t = useTranslations("sell_uploads");
  if (uploads.entries.length === 0) return null;
  return (
    <section aria-label={t("label")} className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {uploads.entries.map((entry) => (
          <UploadLine key={entry.key} entry={entry} queue={queue} />
        ))}
      </ul>
      {uploads.ordering === "settling" && (
        <p role="status" className="type-body-sm text-ink-muted">{t("ordering")}</p>
      )}
      {uploads.ordering === "failed" && (
        <p role="alert" className="type-body-sm flex flex-wrap items-center gap-2">
          {t("ordering_failed")}
          <Button type="button" variant="secondary" size="sm" onClick={() => queue.retryOrdering()}>
            {t("retry")}
          </Button>
        </p>
      )}
    </section>
  );
}

function UploadLine({ entry, queue }: { entry: UploadEntry; queue: UploadQueue }) {
  const t = useTranslations("sell_uploads");
  const { key, name, stage, hold } = entry;
  return (
    <RowCard data-testid="draft-upload" cardClassName="items-start gap-4">
      <FileRowBody>
        <Foreign>{name}</Foreign>
        <p className="type-body-sm text-ink-muted" role="status">
          <UploadStatus entry={entry} />
        </p>
        {entry.progress !== null && (
          <progress
            className="w-full max-w-60 accent-brand"
            value={entry.progress}
            max={1}
            aria-label={t("uploading_file", { name })}
          />
        )}
        {entry.problem && <ProblemMessage problem={entry.problem} />}
        <div className="flex flex-wrap gap-2">
          {hold === "choose" &&
            DESTINATIONS.map((destination) => (
              <Button
                key={destination}
                type="button"
                variant="secondary"
                aria-label={t(`choose_file.${destination}`, { name })}
                onClick={() => queue.choose(key, destination)}
              >
                {t(`choose.${destination}`)}
              </Button>
            ))}
          {entry.inspectionFailed && (
            <Button type="button" variant="outline" onClick={() => queue.checkAgain(key)}>
              {t("check_again")}
            </Button>
          )}
          {hold === "wrong_licence" && (
            <FileButton
              label={t("replace")}
              accessibleName={t("replace_file", { name })}
              rules={DOCUMENT_RULES}
              single
              onFiles={([file]) => file && queue.replace(key, file)}
            />
          )}
          {stage === "failed" && (
            <Button type="button" variant="secondary" onClick={() => queue.retry(key)}>
              {t("retry")}
            </Button>
          )}
          {(stage === "failed" || hold === "choose") && (
            <Button type="button" variant="outline" aria-label={t("skip_file", { name })} onClick={() => queue.skip(key)}>
              {t("skip")}
            </Button>
          )}
          {stage !== "removing" && (
            <Button type="button" variant="outline" aria-label={t("remove_file", { name })} onClick={() => queue.remove(key)}>
              {t("remove")}
            </Button>
          )}
        </div>
      </FileRowBody>
    </RowCard>
  );
}

/** Where the file is going, and for a stored meter photo the km read from it (the source). */
function UploadStatus({ entry }: { entry: UploadEntry }) {
  const t = useTranslations("sell_uploads");
  const formats = useFormats();
  const { stage, hold, destination, meterKm } = entry;
  if (stage === "held") return t(hold === "wrong_licence" ? "status.wrong_licence" : "status.choose");
  if (stage === "stored" && destination === "odometer" && meterKm !== null) {
    return t.rich("status.meter_read", { km: formats.number(meterKm), ...BIDI_TAGS });
  }
  if (stage === "stored") return t(`status.stored.${destination!}`);
  if (stage === "waiting") return t(`status.waiting.${destination!}`);
  return t(`status.${stage}`);
}
