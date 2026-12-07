"use client";

import { useRef } from "react";
import { Button } from "@/components/ui/button";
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
      <Button type="button" variant="secondary" disabled={disabled} onClick={() => input.current?.click()}>
        {label}
      </Button>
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
