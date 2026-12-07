"use client";

import { useTranslations } from "next-intl";
import Image from "next/image";
import { Foreign } from "@/components/text/Bidi";
import { photoSource } from "@/lib/api/listing-browser";
import type { PhotoRef } from "@/lib/api/types";
import { MAX_PHOTOS, PHOTO_RULES } from "@/lib/file-rules";
import { FileButton } from "./FileButton";
import { SellerSection } from "./SellerSection";
import { UploadRowFrame } from "./UploadRowFrame";
import type { Uploads } from "./useUploads";

/** L-11: up to 8 photos, in upload order; the first is the cover. */
export function PhotoUploads({ photos }: { photos: Uploads<PhotoRef> }) {
  const t = useTranslations("seller");
  return (
    <SellerSection headingId="photos-heading" heading={t("photos_heading")}>
      <p className="type-body-sm text-ink-muted">{t("photos_hint")}</p>
      <ul className="flex flex-col gap-2">
        {photos.rows.map((row, index) => {
          const name = row.fileName ?? t("photo_alt", { number: index + 1 });
          return (
            <UploadRowFrame key={row.key} row={row} name={name} onDelete={photos.remove}>
              {row.item ? (
                <Image
                  className="h-[72px] rounded-sm object-cover"
                  src={photoSource(row.item.url)}
                  alt={name}
                  width={96}
                  height={72}
                  unoptimized
                />
              ) : (
                <Foreign>{name}</Foreign>
              )}
            </UploadRowFrame>
          );
        })}
      </ul>
      <div>
        <FileButton
          label={t("add_photos")}
          rules={PHOTO_RULES}
          onFiles={photos.add}
          disabled={photos.rows.filter((row) => !row.problem).length >= MAX_PHOTOS}
        />
      </div>
    </SellerSection>
  );
}
