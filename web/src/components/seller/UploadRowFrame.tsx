"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import formStyles from "@/components/form/form.module.css";
import type { UploadRow } from "./useUploads";
import styles from "./seller.module.css";

interface UploadRowFrameProps<Item> {
  row: UploadRow<Item>;
  /** How the row is named for the progress bar and the delete button. */
  name: string;
  onDelete: (row: UploadRow<Item>) => void;
  children: ReactNode;
}

/** One file's row: what it is, its progress while uploading, its own error, and delete. */
export function UploadRowFrame<Item>({ row, name, onDelete, children }: UploadRowFrameProps<Item>) {
  const t = useTranslations("seller");
  return (
    <li className={styles.uploadRow} data-testid="upload-row">
      <div className={styles.uploadBody}>
        {children}
        {row.progress !== null && (
          <progress className={styles.progress} value={row.progress} max={1} aria-label={t("uploading", { name })} />
        )}
        {row.problem && <ProblemMessage problem={row.problem} />}
      </div>
      <button
        type="button"
        className={formStyles.secondaryButton}
        disabled={row.progress !== null}
        aria-label={t("delete_file", { name })}
        onClick={() => onDelete(row)}
      >
        {t("delete")}
      </button>
    </li>
  );
}
