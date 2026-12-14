"use client";

import { useTranslations } from "next-intl";
import Image from "next/image";
import { useEffect, useRef, type ComponentProps } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { Foreign } from "@/components/text/Bidi";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { photoSource } from "@/lib/api/listing-browser";
import type { GalleryReview, GalleryReviewItem, GalleryReviewStatus } from "@/lib/api/types";
import { MAX_PHOTOS, PHOTO_RULES } from "@/lib/file-rules";
import { FileButton } from "./FileButton";
import { canBeCover, canMove, galleryReady, reviewSummary, type GalleryRow } from "./gallery-review";
import { FileRowBody, RowCard } from "./RowCard";
import { SellerSection } from "./SellerSection";
import type { Gallery } from "./useGallery";

const STATUS_TINT = {
  queued: "neutral",
  reviewing: "neutral",
  accepted: "verified",
  needs_reference: "flag",
  unclear: "flag",
  rejected: "flag",
  unavailable: "neutral",
} as const satisfies Record<GalleryReviewStatus, ComponentProps<typeof Badge>["variant"]>;

interface GalleryPhotosProps {
  gallery: Gallery;
  review: GalleryReview;
  /** A gallery published before reviews, shown without a checked label. */
  legacy: boolean;
  /** A live listing whose buyers still see the published photos while this set is checked. */
  live: boolean;
  /** Photos a submit refusal named, while that refusal still applies. */
  refusedIds: ReadonlySet<string>;
  /** The review shown is the server's latest: no photo write is waiting for a later read. */
  settled: boolean;
  /** The last owner read failed, so the review shown may be out of date. */
  refreshFailed: boolean;
}

/** 056J2 J2.1–4: every photo with its own review status, reasons and next step, the cover
 * and order controls, and the gallery's progress, in both the seller page and the sell chat. */
export function GalleryPhotos({ gallery, review, legacy, live, refusedIds, settled, refreshFailed }: GalleryPhotosProps) {
  const t = useTranslations("seller");
  const list = useRef<HTMLOListElement>(null);
  const items = gallery.rows.flatMap(({ item, local }) => (item && !(local && !local.photo) ? [item] : []));
  const { moved } = gallery;

  useEffect(() => {
    if (!moved) return;
    const row = list.current?.querySelector<HTMLElement>(`[data-photo-id="${moved.id}"]`);
    const control = row?.querySelector<HTMLElement>('[data-order-control]:not([aria-disabled="true"])');
    (control ?? row)?.focus();
  }, [moved]);

  return (
    <SellerSection headingId="photos-heading" heading={t("photos_heading")}>
      <p className="type-body-sm text-ink-muted">{t("photos_hint")}</p>
      {legacy ? (
        <p>{t("gallery.legacy_note")}</p>
      ) : (
        <>
          {live && <p>{t("gallery.live_note")}</p>}
          <GallerySummary review={review} gallery={gallery} settled={settled} refreshFailed={refreshFailed} />
        </>
      )}
      {gallery.problem && <ProblemMessage problem={gallery.problem} />}
      <ol ref={list} className="flex flex-col gap-2" aria-busy={gallery.busy === "order"}>
        {gallery.rows.map((row, index) => (
          <GalleryPhotoRow
            key={row.key}
            row={row}
            index={index}
            items={items}
            gallery={gallery}
            legacy={legacy}
            refused={row.item !== null && refusedIds.has(row.item.id)}
          />
        ))}
      </ol>
      <p aria-live="polite" className="sr-only">
        {moved && t("gallery.moved", { position: moved.position, total: moved.total })}
      </p>
      <div>
        <FileButton
          label={t("add_photos")}
          rules={PHOTO_RULES}
          onFiles={gallery.add}
          disabled={gallery.rows.filter(({ local }) => !local?.problem).length >= MAX_PHOTOS}
        />
      </div>
    </SellerSection>
  );
}

interface GallerySummaryProps {
  review: GalleryReview;
  gallery: Gallery;
  settled: boolean;
  refreshFailed: boolean;
}

/** The gallery's progress in one sentence. An outcome is only stated for the server's latest
 * review: while a write waits for its read, or after a failed read, the page says so instead. */
function GallerySummary({ review, gallery, settled, refreshFailed }: GallerySummaryProps) {
  const t = useTranslations("seller.gallery");
  const summary = reviewSummary(review);
  let text: string | null = null;
  if (refreshFailed) text = t("summary_refresh");
  else if (!settled && !gallery.pending) text = t("summary_syncing");
  else if (summary.unavailable > 0) text = t("summary_unavailable");
  else if (gallery.pending) text = t("summary_pending", { done: summary.done, total: summary.total });
  else if (summary.attention > 0) text = t("summary_attention", { count: summary.attention });
  else if (galleryReady(review)) text = t("summary_ready");
  else if (summary.total > 0) text = t("summary_cover");
  return (
    <>
      <p role="status">{text}</p>
      {summary.unavailable > 0 && !refreshFailed && (
        <div>
          <Button type="button" variant="secondary" disabled={gallery.busy === "retry"} onClick={gallery.retry}>
            {t("retry")}
          </Button>
        </div>
      )}
      {refreshFailed && (
        <div>
          <Button type="button" variant="secondary" onClick={gallery.lookAgain}>
            {t("look_again")}
          </Button>
        </div>
      )}
      {gallery.stalled && !refreshFailed && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="type-body-sm text-ink-muted">{t("stalled")}</p>
          <Button type="button" variant="secondary" onClick={gallery.lookAgain}>
            {t("look_again")}
          </Button>
        </div>
      )}
    </>
  );
}

interface GalleryPhotoRowProps {
  row: GalleryRow;
  index: number;
  /** The stored photos in display order, for the order controls. */
  items: GalleryReviewItem[];
  gallery: Gallery;
  legacy: boolean;
  refused: boolean;
}

function GalleryPhotoRow({ row, index, items, gallery, legacy, refused }: GalleryPhotoRowProps) {
  const t = useTranslations("seller");
  const { item, local } = row;
  const number = index + 1;
  const inFlight = local !== null && local.photo === null;
  const name = inFlight ? local.fileName : t("photo_alt", { number });
  const position = item ? items.findIndex(({ id }) => id === item.id) : -1;
  const problem = local?.problem ?? (item ? gallery.itemProblems[item.id] : undefined);

  return (
    <RowCard
      data-testid="gallery-photo"
      data-photo-id={item?.id}
      tabIndex={-1}
      cardClassName="flex-col items-start gap-3 sm:flex-row"
    >
      <FileRowBody>
        {item && !inFlight ? (
          <Image className="h-[72px] w-24 rounded-sm object-cover" src={photoSource(item.url)} alt={name} width={96} height={72} unoptimized />
        ) : (
          <Foreign>{name}</Foreign>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {item && !inFlight && <span className="font-semibold">{name}</span>}
          {position === 0 && <Badge>{t("gallery.cover")}</Badge>}
          {item && !inFlight && !legacy && (
            <Badge variant={STATUS_TINT[item.status]} className={STATUS_TINT[item.status] === "neutral" ? "text-ink-muted" : undefined}>
              {t(`gallery.status.${item.status}`)}
            </Badge>
          )}
          {item && !legacy && item.role !== "none" && <span className="type-body-sm text-ink-muted">{t(`gallery.role.${item.role}`)}</span>}
        </div>
        {legacy && item && <p className="type-body-sm text-ink-muted">{t("gallery.legacy")}</p>}
        {item && !legacy && item.reasons.length > 0 && (
          <ul className="type-body-sm flex list-disc flex-col gap-1 ps-5">
            {item.reasons.map((reason) => (
              <li key={reason}>{t(`gallery.reason.${reason}`)}</li>
            ))}
          </ul>
        )}
        {item && !legacy && item.action !== "none" && item.action !== "retry" && (
          <p className="type-body-sm">{t(`gallery.action.${item.action}`)}</p>
        )}
        {refused && <p className="type-body-sm text-flag">{t("gallery.refused")}</p>}
        {local?.progress !== null && local?.progress !== undefined && (
          <progress className="w-full max-w-60 accent-brand" value={local.progress} max={1} aria-label={t("uploading", { name: local.fileName })} />
        )}
        {problem && <ProblemMessage problem={problem} />}
      </FileRowBody>
      <div className="flex flex-wrap gap-2">
        {item && !inFlight && !legacy && (item.action === "replace" || item.action === "retake") && (
          <FileButton
            single
            label={t(`gallery.${item.action}`)}
            accessibleName={t(`gallery.${item.action}_photo`, { number })}
            rules={PHOTO_RULES}
            onFiles={([file]) => file && void gallery.replace(row, file)}
          />
        )}
        {position >= 0 && !legacy && <OrderControls position={position} number={number} items={items} gallery={gallery} />}
        <Button
          type="button"
          variant="secondary"
          disabled={local?.progress !== null && local?.progress !== undefined}
          aria-label={t("delete_file", { name })}
          onClick={() => void gallery.remove(row)}
        >
          {t("delete")}
        </Button>
      </div>
    </RowCard>
  );
}

interface OrderControlsProps {
  position: number;
  number: number;
  items: GalleryReviewItem[];
  gallery: Gallery;
}

/** Buttons, not dragging, so the order works by keyboard and screen reader. A move the server
 * would refuse stays focusable but says it is unavailable. */
function OrderControls({ position, number, items, gallery }: OrderControlsProps) {
  const t = useTranslations("seller.gallery");
  const allowed = (to: number) => gallery.orderable && gallery.busy === null && canMove(items, position, to);
  const control = (kind: "make_cover" | "move_earlier" | "move_later", to: number) => (
    <Button
      type="button"
      variant="outline"
      size="sm"
      data-order-control
      aria-label={t(`${kind}_photo`, { number })}
      aria-disabled={!allowed(to)}
      onClick={() => allowed(to) && void gallery.move(position, to)}
    >
      {t(kind)}
    </Button>
  );
  return (
    <>
      {position > 0 && canBeCover(items[position]) && control("make_cover", 0)}
      {control("move_earlier", position - 1)}
      {control("move_later", position + 1)}
    </>
  );
}
