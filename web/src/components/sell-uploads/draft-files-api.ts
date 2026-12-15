import { apiRequest, jsonBody } from "@/lib/api/request";
import { uploadFile } from "@/lib/api/upload";

/** Where a draft file is kept: only `gallery` can ever be shown to buyers. */
export type DraftFilePurpose = "gallery" | "odometer" | "document";

/** 065C: what one file is, read privately before anything is stored. Never the plate itself. */
export interface FileInspectionOut {
  kind: "gallery" | "licence" | "odometer" | "document" | "uncertain";
  /** An odometer's total in km, read without doubt; null otherwise. */
  mileage_km: number | null;
  plate_match: "match" | "mismatch" | "unknown";
  reason: "unclear_image" | "mixed_content" | "trip_meter" | "miles" | "model_reply_invalid" | null;
}

/** 059G DF-2: the fields of a stored draft file that the upload queue reads. */
export interface StoredDraftFile {
  id: string;
  purpose: DraftFilePurpose;
  position: number;
  original_filename: string;
  role: "reference" | "exterior" | "detail" | "none";
}

export interface DraftFileUploadOut {
  file: StoredDraftFile;
  /** The draft's revision after this upload. */
  revision: number;
}

const BASE = "/api/listing";

function draftPath(draftId: string): string {
  return `${BASE}/sell/drafts/${encodeURIComponent(draftId)}`;
}

/** 065C: identifies one file for its owner's draft. Nothing is stored. */
export function inspectDraftFile(draftId: string, file: File): Promise<FileInspectionOut> {
  const form = new FormData();
  form.append("file", file);
  return apiRequest(`${draftPath(draftId)}/inspect-file`, { method: "POST", body: form });
}

/** DF-2: stores one file under `purpose` as one revision; a retry reuses `operationId`. */
export function uploadDraftFile(
  draftId: string,
  file: File,
  purpose: DraftFilePurpose,
  expectedRevision: number,
  operationId: string,
  onProgress: (fraction: number) => void,
): Promise<DraftFileUploadOut> {
  return uploadFile(`${draftPath(draftId)}/files`, file, onProgress, {
    purpose,
    expected_revision: String(expectedRevision),
    operation_id: operationId,
  });
}

/** DF-3: removes one file as one revision. */
export function deleteDraftFile(
  draftId: string,
  fileId: string,
  expectedRevision: number,
  operationId: string,
): Promise<void> {
  const query = new URLSearchParams({ expected_revision: String(expectedRevision), operation_id: operationId });
  return apiRequest(`${draftPath(draftId)}/files/${encodeURIComponent(fileId)}?${query}`, { method: "DELETE" });
}

/** 059G: every gallery file in display order; the first is the cover. */
export function saveGalleryOrder(
  draftId: string,
  galleryOrder: string[],
  expectedRevision: number,
  operationId: string,
): Promise<{ revision: number }> {
  return apiRequest(draftPath(draftId), {
    method: "PATCH",
    ...jsonBody({ gallery_order: galleryOrder, expected_revision: expectedRevision, operation_id: operationId }),
  });
}
