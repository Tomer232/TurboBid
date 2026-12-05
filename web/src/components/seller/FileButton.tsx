"use client";

import { useRef } from "react";
import formStyles from "@/components/form/form.module.css";
import type { FileRules } from "@/lib/file-rules";

interface FileButtonProps {
  label: string;
  rules: FileRules;
  onFiles: (files: File[]) => void;
  disabled?: boolean;
}

/** A button that opens the file picker: a real button, so it takes focus and shows the
 * focus ring, unlike a bare file input. */
export function FileButton({ label, rules, onFiles, disabled }: FileButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className={formStyles.secondaryButton}
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        {label}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept={rules.types.join(",")}
        aria-label={label}
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])]);
          // The same file can be chosen again after a failed upload.
          event.target.value = "";
        }}
      />
    </>
  );
}
