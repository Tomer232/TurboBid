"use client";

import { Camera } from "lucide-react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

interface CameraButtonProps {
  label: string;
  className: string;
  disabled: boolean;
  onFile: (file: File) => void;
  onAttach: () => void;
}

type View = "closed" | "starting" | "live" | "saving" | "camera_denied" | "camera_unavailable" | { file: File; url: string };

function stop(stream: MediaStream | null) {
  stream?.getTracks().forEach((track) => track.stop());
}

async function snapshot(video: HTMLVideoElement): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.drawImage(video, 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
}

function useCamera() {
  const [view, setView] = useState<View>("closed");
  const preview = useRef<string | null>(null);
  const native = useRef<HTMLInputElement>(null);
  const stream = useRef<MediaStream | null>(null);
  // Permission and JPEG encoding can finish after a close or a new attempt.
  const attempt = useRef(0);

  const release = useCallback(() => {
    attempt.current++;
    const current = stream.current;
    stream.current = null;
    stop(current);
    if (preview.current) URL.revokeObjectURL(preview.current);
    preview.current = null;
  }, []);

  const close = useCallback(() => {
    release();
    setView("closed");
  }, [release]);

  useEffect(() => {
    window.addEventListener("pagehide", close);
    return () => {
      window.removeEventListener("pagehide", close);
      release();
    };
  }, [close, release]);

  const unavailable = useCallback(() => {
    release();
    setView("camera_unavailable");
  }, [release]);

  async function start() {
    release();
    if (!navigator.mediaDevices?.getUserMedia) {
      setView("camera_unavailable");
      native.current?.click();
      return;
    }
    const id = attempt.current;
    setView("starting");
    try {
      const camera = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      if (id !== attempt.current) return stop(camera);
      stream.current = camera;
      setView("live");
    } catch (error) {
      if (id !== attempt.current) return;
      setView(error instanceof DOMException && error.name === "NotAllowedError" ? "camera_denied" : "camera_unavailable");
    }
  }

  function review(file: File) {
    release();
    preview.current = URL.createObjectURL(file);
    setView({ file, url: preview.current });
  }

  async function takePhoto(video: HTMLVideoElement) {
    if (!stream.current) return;
    const encoded = snapshot(video).catch(() => null);
    release();
    const id = attempt.current;
    setView("saving");
    const blob = await encoded;
    if (id !== attempt.current) return;
    if (blob) review(new File([blob], "photo.jpg", { type: blob.type }));
    else unavailable();
  }

  return { view, native, stream, start, close, review, takePhoto, unavailable };
}

export function CameraButton({ label, className, disabled, onFile, onAttach }: CameraButtonProps) {
  const t = useTranslations("sell_chat");
  const { view, native, stream, start, close, review, takePhoto, unavailable } = useCamera();
  const failed = view === "camera_denied" || view === "camera_unavailable";
  return (
    <Dialog open={view !== "closed"} onOpenChange={(open) => open ? void start() : close()}>
      <DialogTrigger asChild>
        <Button type="button" variant="quiet" size="icon" className={className} disabled={disabled}>
          <Camera size={20} strokeWidth={1.5} aria-hidden="true" />
          <span className="sr-only">{label}</span>
        </Button>
      </DialogTrigger>
      <input
        ref={native}
        type="file"
        hidden
        accept="image/jpeg,image/png"
        capture="environment"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file && view !== "closed") review(file);
        }}
      />
      <DialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle>{typeof view === "object" ? t("photo_preview") : label}</DialogTitle>
        {view === "live" && (
          <LivePreview streamRef={stream} label={label} onCapture={takePhoto} onError={unavailable} />
        )}
        {typeof view === "object" && (
          <>
            <Image
              src={view.url}
              unoptimized
              width={640}
              height={480}
              alt={t("photo_preview")}
              className="max-h-[55dvh] w-full object-contain"
              onError={unavailable}
            />
            <Button type="button" disabled={disabled} onClick={() => { close(); onFile(view.file); }}>
              {t("use_photo")}
            </Button>
            <Button type="button" variant="secondary" onClick={start}>{t("retake")}</Button>
          </>
        )}
        {failed && (
          <>
            <p role="alert">{t(view)}</p>
            <Button type="button" onClick={() => native.current?.click()}>{t("native_camera")}</Button>
            <Button type="button" variant="secondary" onClick={() => { close(); onAttach(); }}>{t("attach_file")}</Button>
          </>
        )}
        <Button type="button" variant="outline" onClick={close}>{t("cancel_photo")}</Button>
      </DialogContent>
    </Dialog>
  );
}

interface LivePreviewProps {
  streamRef: React.RefObject<MediaStream | null>;
  label: string;
  onCapture: (video: HTMLVideoElement) => void;
  onError: () => void;
}

function LivePreview({ streamRef, label, onCapture, onError }: LivePreviewProps) {
  const t = useTranslations("sell_chat");
  const videoRef = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const video = videoRef.current!;
    const stream = streamRef.current;
    video.srcObject = stream;
    function disconnected() {
      if (streamRef.current === stream) onError();
    }
    stream?.addEventListener("inactive", disconnected);
    return () => {
      stream?.removeEventListener("inactive", disconnected);
      video.srcObject = null;
    };
  }, [streamRef, onError]);

  return (
    <>
      <video ref={videoRef} aria-label={label} autoPlay muted playsInline className="max-h-[55dvh] w-full object-contain"
        onPlaying={() => setReady(true)} onError={onError} />
      <Button type="button" disabled={!ready} onClick={() => onCapture(videoRef.current!)}>{t("take_photo")}</Button>
    </>
  );
}
