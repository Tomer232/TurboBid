"use client";

import { Paperclip } from "lucide-react";
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { CameraButton } from "./CameraButton";

const ICON_BUTTON = "size-10 flex-none rounded-md text-ink-muted no-underline hover:bg-surface-2 hover:text-ink max-md:size-9";
// 061H U7.1c: a 36px phone button still takes a 44px tap, so on a phone the two buttons' taps
// and the submit button stay 1px apart (2px where the bar has room), never overlapping. Under
// 480px that pixel is all the input's placeholder can spare (CB-4.a).
const TOOLS = "flex flex-none items-center gap-2 max-md:gap-2.5 max-md:px-0.5 max-xs:gap-[9px] max-xs:pe-[3px]";

interface AttachButtonsProps {
  attachLabel: string;
  cameraLabel: string;
  accept: string[];
  disabled: boolean;
  onFile: (file: File) => void;
}

export function AttachButtons({ attachLabel, cameraLabel, accept, disabled, onFile }: AttachButtonsProps) {
  const input = useRef<HTMLInputElement>(null);
  const attach = () => input.current?.click();

  return (
    <div className={TOOLS}>
      <Button type="button" variant="quiet" size="icon" className={ICON_BUTTON} disabled={disabled} onClick={attach}>
        <Paperclip size={20} strokeWidth={1.5} aria-hidden="true" />
        <span className="sr-only">{attachLabel}</span>
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        accept={accept.join(",")}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
      <CameraButton label={cameraLabel} className={ICON_BUTTON} disabled={disabled} onFile={onFile} onAttach={attach} />
    </div>
  );
}
