"use client";

import { useRef } from "react";
import { Button } from "@/components/ui/button";
import type { FileRules } from "@/lib/file-rules";

interface FileButtonProps {
  label: string;
  rules: FileRules;
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  /** One file only, as when replacing a photo. */
  single?: boolean;
  variant?: "secondary" | "outline";
  /** A fuller accessible name than the visible label, such as which photo it replaces. */
  accessibleName?: string;
}

/** A button that opens the file picker: a real button, so it takes focus and shows the
 * focus ring, unlike a bare file input. */
export function FileButton({ label, rules, onFiles, disabled, single = false, variant = "secondary", accessibleName }: FileButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        type="button"
        variant={variant}
        disabled={disabled}
        aria-label={accessibleName}
        onClick={() => input.current?.click()}
      >
        {label}
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        multiple={!single}
        accept={rules.types.join(",")}
        aria-label={accessibleName ?? label}
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])]);
          // The same file can be chosen again after a failed upload.
          event.target.value = "";
        }}
      />
    </>
  );
}
