"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { Button } from "@/components/ui/button";
import { FileRowBody, RowCard } from "./RowCard";
import type { UploadRow } from "./useUploads";

interface UploadRowFrameProps<Item> {
  row: UploadRow<Item>;
  /** How the row is named for the progress bar and the delete button. */
  name: string;
  onDelete?: (row: UploadRow<Item>) => void;
  children: ReactNode;
}

/** One file's row: what it is, its progress while uploading, its own error, and delete. */
export function UploadRowFrame<Item>({ row, name, onDelete, children }: UploadRowFrameProps<Item>) {
  const t = useTranslations("seller");
  return (
    <RowCard data-testid="upload-row" cardClassName="items-start gap-4">
      <FileRowBody>
        {children}
        {row.progress !== null && (
          <progress
            className="w-full max-w-60 accent-brand"
            value={row.progress}
            max={1}
            aria-label={t("uploading", { name })}
          />
        )}
        {row.problem && <ProblemMessage problem={row.problem} />}
      </FileRowBody>
      {onDelete && (
        <Button
          type="button"
          variant="secondary"
          disabled={row.progress !== null}
          aria-label={t("delete_file", { name })}
          onClick={() => onDelete(row)}
        >
          {t("delete")}
        </Button>
      )}
    </RowCard>
  );
}
