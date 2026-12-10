"use client";

import { Camera, Paperclip, type LucideIcon } from "lucide-react";
import { useRef, type ChangeEvent } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// SW-1: a 44px quiet button, its name for screen readers only.
const ICON_BUTTON = "size-10 flex-none rounded-md text-ink-muted no-underline hover:bg-surface-2 hover:text-ink max-md:size-9";

interface IconPickerProps {
  icon: LucideIcon;
  label: string;
  accept: string[];
  /** `environment` opens the device's back camera instead of the file picker. */
  capture?: "environment";
  className?: string;
  disabled: boolean;
  onFile: (file: File) => void;
}

/** A button that opens a hidden file input, one file at a time. */
function IconPicker({ icon: Icon, label, accept, capture, className, disabled, onFile }: IconPickerProps) {
  const input = useRef<HTMLInputElement>(null);

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // The same file can be chosen again after a refusal.
    event.target.value = "";
    if (file) onFile(file);
  }

  return (
    <>
      <Button
        type="button"
        variant="quiet"
        size="icon"
        className={cn(ICON_BUTTON, className)}
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        <Icon size={20} strokeWidth={1.5} aria-hidden="true" />
        <span className="sr-only">{label}</span>
      </Button>
      <input ref={input} type="file" hidden tabIndex={-1} accept={accept.join(",")} capture={capture} onChange={choose} />
    </>
  );
}

interface AttachButtonsProps {
  attachLabel: string;
  cameraLabel: string;
  /** The types the attach button offers; the camera takes JPEG or PNG photos only. */
  accept: string[];
  disabled: boolean;
  onFile: (file: File) => void;
}

const PHOTO_TYPES = ["image/jpeg", "image/png"];

/** Spec 024 SW-1, SW-2: attach a file, or take a photo with the device's camera. The camera
 * button shows only where the primary pointer is coarse (phones and tablets): a desktop
 * browser ignores `capture`, so there it would be a second attach button. */
export function AttachButtons({ attachLabel, cameraLabel, accept, disabled, onFile }: AttachButtonsProps) {
  return (
    <>
      <IconPicker icon={Paperclip} label={attachLabel} accept={accept} disabled={disabled} onFile={onFile} />
      <IconPicker
        icon={Camera}
        label={cameraLabel}
        accept={PHOTO_TYPES}
        capture="environment"
        className="hidden pointer-coarse:inline-flex"
        disabled={disabled}
        onFile={onFile}
      />
    </>
  );
}
