// 065K: private seller drafts for the demo mock, shaped like listing-service's
// `/api/v1/sell/drafts` routes (contracts/openapi/listing.json, 059F and 059G). The shared mock
// API has no drafts, and changing it would collide with the 065 web tasks, so the rehearsal
// keeps them here. No HTTP in this module: demo-api.mjs serves it and demo-api.check.mjs
// tests it directly.

import { randomUUID } from "node:crypto";
import { plateLookup } from "../../test/fixtures.mjs";

const LISTABLE_OUTCOMES = new Set(["ok", "ok_personal_import"]);
const CONTENT_TYPES = new Set(["image/jpeg", "image/png", "application/pdf"]);
const IMAGE_TYPES = new Set(["image/jpeg", "image/png"]);
const MAX_GALLERY = 8;
const MAX_EVIDENCE = 10;
const REQUIRED_TERMS = ["mileage", "starting_price", "duration"];
const TERM_FIELDS = ["mileage", "starting_price", "reserve_price", "duration", "custom_ends_at"];

/** A structured error as listing-service sends it. */
export function problem(status, code, extra = {}) {
  return { status, body: { type: "about:blank", title: code, status, detail: code, code, request_id: null, ...extra } };
}

function answer(status, body) {
  return { status, body };
}

/** What the mock's file inspection decides from a file name (see fixtures.mjs `photo`). */
export function inspectByName(name, contentType) {
  const meter = /^meter-(\d+)-/.exec(name);
  if (meter) return { kind: "odometer", mileage_km: Number(meter[1]), plate_match: "unknown", reason: null };
  if (name.startsWith("trip-")) return { kind: "odometer", mileage_km: null, plate_match: "unknown", reason: "trip_meter" };
  if (name.startsWith("licence-")) return { kind: "licence", mileage_km: null, plate_match: "match", reason: null };
  if (name.startsWith("other-licence-")) return { kind: "licence", mileage_km: null, plate_match: "mismatch", reason: null };
  if (name.startsWith("blurry-")) return { kind: "uncertain", mileage_km: null, plate_match: "unknown", reason: "unclear_image" };
  if (!IMAGE_TYPES.has(contentType)) return { kind: "document", mileage_km: null, plate_match: "unknown", reason: null };
  return { kind: "gallery", mileage_km: null, plate_match: "unknown", reason: null };
}

function automaticTitle(car) {
  if (!car || car.status === "personal_import") return { he: "רכב בייבוא אישי", en: "Personally imported car" };
  const name = (make, model) => [make, model, car.year].filter(Boolean).join(" ");
  return { he: name(car.make_he, car.model_he), en: name(car.make_en, car.commercial_name) };
}

function missingTerms(terms) {
  const missing = REQUIRED_TERMS.filter((field) => terms[field] == null);
  if (terms.duration === "custom" && !terms.custom_ends_at) missing.push("custom_ends_at");
  return missing;
}

function nextStep(draft) {
  if (!draft.files.some((file) => file.purpose === "gallery")) return "photos";
  return missingTerms(draft.terms)[0] ?? "review";
}

/** Every draft of every owner, with each write's operation remembered for retries. */
export class DraftStore {
  constructor({ enabled = false, galleryReview = false, now = () => new Date() } = {}) {
    this.enabled = enabled;
    this.galleryReview = galleryReview;
    this.now = now;
    this.drafts = new Map();
    this.operations = new Map();
  }

  /** The owner's view of a draft, or of the listing it became. */
  view(draft) {
    if (draft.destination) return { ...draft.destination };
    const visible = { ...draft };
    delete visible.owner;
    delete visible.destination;
    return {
      ...visible,
      files: draft.files.map((file) => ({ ...file })),
      missing: missingTerms(draft.terms),
      next_step: nextStep(draft),
      server_time: this.now().toISOString(),
    };
  }

  /** A retried write answers as it first did; the first try runs `write` and is kept. */
  once(owner, operationId, write) {
    if (typeof operationId !== "string" || operationId === "") return problem(422, "validation_error");
    const key = `${owner}:${operationId}`;
    const kept = this.operations.get(key);
    if (kept) return kept;
    const result = write();
    if (result.status < 400) this.operations.set(key, result);
    return result;
  }

  ownDraft(owner, id) {
    const draft = this.drafts.get(id);
    return draft && draft.owner === owner ? draft : null;
  }

  /** The draft a change may apply to, or the refusal. */
  writable(owner, id, expectedRevision) {
    const draft = this.ownDraft(owner, id);
    if (!draft) return { refusal: problem(404, "draft_not_found") };
    if (draft.destination) return { refusal: problem(409, "draft_converted", { destination: { ...draft.destination } }) };
    if (!this.enabled) return { refusal: problem(409, "draft_writes_disabled") };
    if (draft.revision !== expectedRevision) return { refusal: problem(409, "draft_changed", { revision: draft.revision }) };
    return { draft };
  }

  saved(draft) {
    draft.revision += 1;
    draft.saved_at = this.now().toISOString();
  }

  start(owner, { plate, operation_id: operationId }) {
    if (!this.enabled) return problem(409, "draft_writes_disabled");
    return this.once(owner, operationId, () => {
      const digits = String(plate ?? "").replace(/[\s-]/g, "");
      if (!/^\d{7,8}$/.test(digits)) return problem(422, "invalid_plate");
      const existing = [...this.drafts.values()].find((draft) => draft.owner === owner && draft.plate === digits);
      if (existing) return answer(200, this.view(existing));
      const lookup = plateLookup(digits);
      if (!LISTABLE_OUTCOMES.has(lookup.outcome)) return problem(422, lookup.outcome);
      const at = this.now().toISOString();
      const title = automaticTitle(lookup.car);
      const draft = {
        id: randomUUID(),
        kind: "intake",
        state: "open",
        owner,
        plate: digits,
        car: lookup.car,
        revision: 1,
        created_at: at,
        saved_at: at,
        terms: {},
        description: null,
        deferred_steps: [],
        files: [],
        title,
        title_automatic: title,
        title_source: { he: "automatic", en: "automatic" },
        destination: null,
      };
      this.drafts.set(draft.id, draft);
      return answer(201, this.view(draft));
    });
  }

  read(owner, id) {
    const draft = this.ownDraft(owner, id);
    if (!draft) return problem(404, "draft_not_found");
    const view = this.view(draft);
    // Model one pending owner read before the fixture review settles. No review runs when off.
    for (const file of draft.files) {
      if (file.status !== "reviewing") continue;
      file.status = "accepted";
      file.role = file.original_filename.startsWith("front-") ? "reference" : "detail";
    }
    return answer(200, view);
  }

  list(owner) {
    const items = [...this.drafts.values()].filter((draft) => draft.owner === owner && !draft.destination).map((draft) => this.view(draft));
    return answer(200, { items, page: 1, page_size: 20, total: items.length });
  }

  change(owner, id, body) {
    return this.once(owner, body.operation_id, () => {
      const { draft, refusal } = this.writable(owner, id, body.expected_revision);
      if (refusal) return refusal;
      if (body.gallery_order) {
        const gallery = draft.files.filter((file) => file.purpose === "gallery");
        const sameSet = body.gallery_order.length === gallery.length && gallery.every((file) => body.gallery_order.includes(file.id));
        if (!sameSet) return problem(422, "invalid_gallery_order");
        for (const file of gallery) file.position = body.gallery_order.indexOf(file.id);
      }
      for (const field of TERM_FIELDS) {
        if (!(field in body)) continue;
        if (body[field] === null) delete draft.terms[field];
        else draft.terms[field] = body[field];
      }
      if (draft.terms.reserve_price != null && draft.terms.starting_price != null && draft.terms.reserve_price < draft.terms.starting_price) {
        return problem(422, "reserve_below_start");
      }
      if (body.description) draft.description = { ...(draft.description ?? { he: "", en: "" }), ...body.description };
      for (const language of ["he", "en"]) {
        const override = body.title_overrides?.[language];
        if (override === undefined) continue;
        draft.title[language] = override ?? draft.title_automatic[language];
        draft.title_source[language] = override ? "manual" : "automatic";
      }
      if (body.deferred_steps) draft.deferred_steps = [...body.deferred_steps];
      this.saved(draft);
      return answer(200, this.view(draft));
    });
  }

  remove(owner, id, { expected_revision: expectedRevision, operation_id: operationId }) {
    return this.once(owner, operationId, () => {
      const draft = this.ownDraft(owner, id);
      if (!draft) return problem(404, "draft_not_found");
      if (draft.destination) return problem(409, "draft_converted", { destination: { ...draft.destination } });
      if (draft.revision !== expectedRevision) return problem(409, "draft_changed", { revision: draft.revision });
      this.drafts.delete(id);
      return answer(204, null);
    });
  }

  addFile(owner, id, { purpose, expected_revision: expectedRevision, operation_id: operationId }, file) {
    return this.once(owner, operationId, () => {
      const { draft, refusal } = this.writable(owner, id, expectedRevision);
      if (refusal) return refusal;
      if (!CONTENT_TYPES.has(file.type)) return problem(415, "unsupported_file_type");
      if (purpose === "gallery" && !IMAGE_TYPES.has(file.type)) return problem(415, "unsupported_file_type");
      const same = draft.files.filter((kept) => kept.purpose === purpose);
      const limit = purpose === "gallery" ? MAX_GALLERY : MAX_EVIDENCE;
      if (same.length >= limit) return problem(409, purpose === "gallery" ? "too_many_photos" : "too_many_documents");
      const stored = {
        id: randomUUID(),
        purpose,
        position: same.length,
        original_filename: file.name,
        content_type: file.type,
        size_bytes: file.size,
        page_count: file.type === "application/pdf" ? 1 : null,
        status: purpose === "gallery" ? (this.galleryReview ? "reviewing" : "unavailable") : "stored",
        role: "none",
        reasons: [],
        action: purpose === "gallery" && !this.galleryReview ? "retry" : "none",
        received_at: this.now().toISOString(),
      };
      if (purpose === "gallery" && this.galleryReview) {
        for (const item of same) Object.assign(item, { status: "reviewing", role: "none" });
      }
      draft.files.push(stored);
      this.saved(draft);
      return answer(201, { file: { ...stored }, revision: draft.revision });
    });
  }

  readFile(owner, id, fileId) {
    const draft = this.ownDraft(owner, id);
    const file = draft?.files.find((kept) => kept.id === fileId);
    return file ? answer(200, { ...file }) : problem(404, "file_not_found");
  }

  removeFile(owner, id, fileId, { expected_revision: expectedRevision, operation_id: operationId }) {
    return this.once(owner, operationId, () => {
      const draft = this.ownDraft(owner, id);
      if (!draft?.files.some((file) => file.id === fileId)) return problem(404, "file_not_found");
      if (draft.revision !== expectedRevision) return problem(409, "draft_changed", { revision: draft.revision });
      draft.files = draft.files.filter((file) => file.id !== fileId);
      this.saved(draft);
      return answer(204, null);
    });
  }

  /** Why a file may not be inspected, or null. Checked before the file is read: inspection
   * is a draft write's first step, so it needs drafts on (065C). */
  inspectionRefusal(owner, id) {
    const draft = this.ownDraft(owner, id);
    if (!draft) return problem(404, "draft_not_found");
    if (draft.destination) return problem(409, "draft_converted", { destination: { ...draft.destination } });
    if (!this.enabled) return problem(409, "draft_writes_disabled");
    return null;
  }

  inspect(owner, id, file) {
    const refusal = this.inspectionRefusal(owner, id);
    if (refusal) return refusal;
    if (!CONTENT_TYPES.has(file.type)) return problem(415, "unsupported_file_type");
    return answer(200, inspectByName(file.name, file.type));
  }

  /** The draft `complete` may convert, or the refusal; demo-api.mjs creates the listing and
   * then calls `converted`, so a retried completion never creates a second one. */
  completable(owner, id, { expected_revision: expectedRevision, operation_id: operationId }) {
    if (typeof operationId !== "string" || operationId === "") return { kept: problem(422, "validation_error") };
    const kept = this.operations.get(`${owner}:${operationId}`);
    if (kept) return { kept };
    const draft = this.ownDraft(owner, id);
    if (draft?.destination) return { kept: problem(409, "draft_converted", { destination: { ...draft.destination } }) };
    const { refusal } = this.writable(owner, id, expectedRevision);
    if (refusal) return { kept: refusal };
    const missing = missingTerms(draft.terms);
    if (missing.length > 0) return { kept: problem(409, "draft_incomplete", { missing }) };
    return { draft };
  }

  converted(owner, operationId, draft, listingId) {
    draft.destination = { kind: "listing", id: listingId, status: "draft" };
    const result = answer(201, { ...draft.destination });
    this.operations.set(`${owner}:${operationId}`, result);
    return result;
  }
}
