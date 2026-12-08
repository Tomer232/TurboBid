const MIB = 1024 * 1024;

export interface FileRules {
  /** For the file picker's `accept`. */
  types: string[];
  maxBytes: number;
}

/** L-11, D-1: what listing-service accepts. Checked before sending (NF-28); the server checks
 * again and its answer wins. */
export const PHOTO_RULES: FileRules = { types: ["image/jpeg", "image/png"], maxBytes: 5 * MIB };
export const DOCUMENT_RULES: FileRules = {
  types: ["application/pdf", "image/jpeg", "image/png"],
  maxBytes: 10 * MIB,
};
export const MAX_PHOTOS = 8;
/** Spec 024 SL-9: a photo of the plate or the licence, read once and not kept. */
export const PLATE_PHOTO_RULES: FileRules = { types: ["image/jpeg", "image/png"], maxBytes: 10 * MIB };

/** The problem code the server would answer for this file, or null when it would accept it. */
export function fileProblem(file: File, rules: FileRules): string | null {
  if (!rules.types.includes(file.type)) return "unsupported_file_type";
  if (file.size > rules.maxBytes) return "file_too_large";
  return null;
}
