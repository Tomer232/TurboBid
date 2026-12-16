import { getSellDraft, lookUpPlate, sendSellTurn, writeListingText } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type {
  CarCard,
  DraftFileOut,
  ListingDestinationOut,
  LocalizedText,
  PersonalImportCard,
  PlateLookupOut,
  Problem,
  SellDraft,
  SellDraftOut,
  SellTurnOut,
} from "@/lib/api/types";
import { isPersonalImport } from "@/lib/car";
import { amountIn, isBareAmount, mileageProblem, plateIn, startingPriceProblem, withoutPlate } from "@/lib/sell-intake";
import { readCardEdit, type ClaimName, type UnsupportedClaim } from "@/components/draft-preview/card-edit";
import type { HighlightTopic } from "@/components/draft-preview/highlights";
import { publishBlockers } from "@/components/draft-preview/preview-card";
import { ListingCopy } from "@/components/draft-preview/listing-copy";
import { Publication, type PublicationState } from "@/components/draft-preview/publication";
import { UploadQueue, type UploadSnapshot } from "@/components/sell-uploads/upload-queue";
import { DraftWrites, TERM_FIELDS, type DraftChange, type IntakeTerms, type TermField, type WriteOutcome } from "./draft-writes";
import { forgetStoredIntake, readStoredIntake, storeIntake, type StoredIntake } from "./intake-storage";

/** The question the conversation asked last; a bare number answers it. */
export type AskedField = "starting_price" | "mileage";

/** One line of the seller conversation, worded by the page from its catalogue. */
export type IntakeLine =
  | { kind: "seller"; text: string }
  | { kind: "ask"; topic: "plate" | "starting_price" | "photos" | "mileage" }
  | { kind: "car"; plate: string; car: CarCard | PersonalImportCard; lookup: PlateLookupOut }
  | { kind: "value"; field: TermField; value: number | string }
  /** 065B B3: the km the draft starts from, read at the car's last annual test. */
  | { kind: "registry_mileage"; km: number; date: string | null }
  /** 065E: a claim the card leaves out, and why. */
  | { kind: "unsupported"; claim: ClaimName; reason: UnsupportedClaim["reason"] }
  | { kind: "problem"; problem: Problem }
  | { kind: "destination"; destination: ListingDestinationOut }
  | { kind: "sign_in" }
  | { kind: "writes_off" };

export type IntakeEntry = IntakeLine & { id: number };

/** Whether the draft is saved: never before sign-in, and not while saving is switched off. */
export type SaveState = "none" | "sign_in" | "saving" | "saved" | "failed" | "disabled";

/** Where the meter reading came from: typed by the seller, read from an uploaded meter, or the
 * registry's reading at the car's last test, which the draft starts from until either replaces it. */
export type ReadingSource = "typed" | "meter" | "registry";

export interface IntakeState {
  entries: IntakeEntry[];
  plate: string | null;
  car: CarCard | PersonalImportCard | null;
  lookingUp: boolean;
  intakeId: string | null;
  destination: ListingDestinationOut | null;
  terms: IntakeTerms;
  readingSource: ReadingSource | null;
  /** The files the saved draft holds, as the server last listed them. */
  files: DraftFileOut[];
  /** The draft's revision after the last save, file write or read; null before the first. */
  revision: number | null;
  /** 065D: the files on their way into the draft; null until the draft is saved. */
  uploads: UploadSnapshot | null;
  asked: AskedField | null;
  photosAsked: boolean;
  filesSettled: boolean;
  mileageAsked: boolean;
  save: SaveState;
  /** A message is being read by the sell parser. */
  reading: boolean;
  /** 065E: the draft's title as the listing will carry it; null before the first save. */
  title: LocalizedText | null;
  /** 065E: the languages the seller titled themselves. */
  manualTitle: Partial<LocalizedText>;
  /** 065E: topics the seller asked the card to put first. */
  emphasis: HighlightTopic[];
  /** 065E: where Publish is; it outlives a remount of the card. */
  publishing: PublicationState;
}

const EMPTY: IntakeState = {
  entries: [], plate: null, car: null, lookingUp: false, intakeId: null, destination: null,
  terms: {}, readingSource: null, files: [], revision: null, uploads: null, asked: null, photosAsked: false, filesSettled: false,
  mileageAsked: false, save: "none", reading: false, title: null, manualTitle: {}, emphasis: [],
  publishing: { kind: "ready", listingId: null },
};

// Auction length is the parser's to read: "14 days" is no price.
const DURATION_WORDS = /\d+\s*(?:days?|d|hours?|h)\b|ימים|יום|שעות|שבוע|weeks?/iu;

/** Terms a new draft starts with when the seller says nothing about them: seven days, no reserve. */
const DEFAULT_TERMS: IntakeTerms = { duration: "7d" };

const LISTABLE = new Set(["ok", "ok_personal_import"]);

/** Answers to reading a stored draft that mean it is no longer this seller's open draft. */
const DRAFT_GONE = new Set([403, 404, 409, 410]);

/** L-16: the km at the car's last test, a lower bound for any reading. */
export function registryKm(car: CarCard | PersonalImportCard | null): number | null {
  return car && !isPersonalImport(car) ? (car.last_test_km ?? null) : null;
}

/** The languages whose title the seller wrote, as the draft holds them. */
function manualTitleOf(draft: SellDraftOut): Partial<LocalizedText> {
  const languages = (["he", "en"] as const).filter((language) => draft.title_source?.[language] === "manual");
  return Object.fromEntries(languages.map((language) => [language, draft.title[language]]));
}

/** 065B: the seller conversation for one car at a time. It asks for the opening price as soon
 * as a plate is known, while the registry answers; a bare number fills only the question asked;
 * anything else goes to the sell parser once. After an explicit sale and sign-in, every term is
 * saved to the seller's private draft. A new plate starts a new car: nothing crosses vehicles,
 * and answers for the old car are dropped. It lives in the tab's memory, outside React, so a
 * remount (a language switch) carries on with it. */
export class SellerIntake {
  state: IntakeState = EMPTY;
  private account: string | null | undefined = undefined;
  private explicit = false;
  /** Counts cars and resets: a step that answers after either belongs to a car that is gone. */
  private generation = 0;
  private writes: DraftWrites | null = null;
  private uploads: UploadQueue | null = null;
  /** 065E: the listing's bilingual copy for this car, written by listing-service. */
  private copy: ListingCopy | null = null;
  private described = false;
  private publication: Publication | null = null;
  private nextId = 0;
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  read = (): IntakeState => this.state;

  private update(change: Partial<IntakeState>): void {
    this.state = { ...this.state, ...change };
    this.listeners.forEach((listener) => listener());
  }

  private say(...lines: IntakeLine[]): void {
    const added = lines.map((line) => ({ ...line, id: this.nextId++ }));
    this.update({ entries: [...this.state.entries, ...added] });
  }

  private claim(): () => boolean {
    const generation = this.generation;
    return () => this.generation === generation;
  }

  /** The signed-in account, null when signed out. Another account never sees this one's car;
   * signing in carries a visitor's car into their new draft. */
  setAccount(account: string | null): void {
    const previous = this.account;
    this.account = account;
    if (previous === account) return;
    if (previous) {
      this.leave();
      storeIntake(null);
      return;
    }
    if (!this.explicit) return;
    if (!this.state.plate) this.resumeOrAskPlate();
    else this.startWrites();
  }

  /** ADR 017: Sell, with the words that asked for it if any. Explicit, so saving may start.
   * A car already published is done with: Sell opens empty again. */
  start(words: string | null): Promise<Problem | null> {
    if (this.published()) this.leave();
    this.explicit = true;
    if (words) {
      const reading = this.state.plate || plateIn(words) ? undefined : this.resume();
      return reading ? reading.then(() => this.submit(words)) : this.submit(words);
    }
    if (!this.state.plate) this.resumeOrAskPlate();
    return Promise.resolve(null);
  }

  /** The car's draft is a listing now, converted by Publish or found on return. */
  private published(): boolean {
    const { destination, publishing } = this.state;
    return destination !== null || ("listingId" in publishing && publishing.listingId !== null);
  }

  /** Back to Buy: the conversation ends, the saved draft stays. */
  leave(): void {
    this.generation += 1;
    this.stopWrites();
    this.explicit = false;
    this.state = EMPTY;
    this.listeners.forEach((listener) => listener());
  }

  /** A seller message. A refusal of the parser is returned; the conversation keeps its values. */
  async submit(words: string): Promise<Problem | null> {
    const text = words.trim();
    if (!text) return null;
    const plate = plateIn(text, this.state.asked !== null && isBareAmount(text));
    if (this.publication?.locked && (!plate || plate === this.state.plate)) return null;
    this.say({ kind: "seller", text });
    const rest = plate ? withoutPlate(text, plate) : text;
    const hasNumber = /\d/u.test(rest);
    if (plate && plate !== this.state.plate) this.chooseCar(plate, !hasNumber);
    if (isBareAmount(rest) && this.fillAmount(rest)) return null;
    if (!plate && this.cardEditable() && !DURATION_WORDS.test(rest) && this.editCard(rest)) return null;
    // Words with no number beside a plate add nothing a model call would find; without any car
    // yet, they can only be asked for the plate.
    if ((plate && !hasNumber) || !(this.state.plate || hasNumber)) {
      if (!this.state.plate) this.ask("plate");
      return null;
    }
    return this.parse(text);
  }

  /** 065D: the seller's files finished or were skipped, with the meter reading if one was read.
   * Typed km always win. Without a reading any more (its meter removed, or contradicted by
   * another), km that came from a meter go back to the registry's reading, or are cleared and
   * asked for once when the car has none. */
  filesSettled(reading: number | null): void {
    this.update({ filesSettled: true });
    const { readingSource, terms } = this.state;
    if (readingSource !== "typed") {
      if (reading !== null && reading !== terms.mileage) this.setMileage(reading, "meter");
      else if (reading === null && readingSource === "meter") this.withdrawMeterReading();
    }
    this.askNext();
  }

  /** 065D: where file and card writes go, one revision at a time with the conversation's saves.
   * Null until the draft is saved. */
  draftRevision(): DraftWrites | null {
    return this.state.intakeId ? this.writes : null;
  }

  /** 065D: the queue every attach, camera and drop of this draft goes through; null until the
   * draft is saved, when a photo can still be a plate photo. */
  uploadQueue(): UploadQueue | null {
    return this.publication?.locked ? null : this.uploads;
  }

  /** 065D: files for the draft. False when there is no saved draft to take them yet. */
  addFiles(files: File[]): boolean {
    if (!this.uploads || this.publication?.locked) return false;
    this.uploads.add(files);
    return true;
  }

  /** The seller may delete the saved draft: it is open, and Publish has not started with it. */
  canDeleteDraft(): boolean {
    return Boolean(this.state.intakeId && this.writes && !this.published() && !this.publication?.locked);
  }

  /** PD-4: deletes the saved draft after the writes on their way, then opens Sell empty, as a
   * first-time seller sees it. A draft that became a listing shows it instead. A refusal is
   * returned, and the draft stays as it was. */
  async deleteDraft(): Promise<Problem | null> {
    const { writes } = this;
    const { intakeId } = this.state;
    if (!writes || !intakeId || !this.canDeleteDraft()) return null;
    try {
      const deleted = await writes.delete();
      if (!deleted || this.writes !== writes) return null;
    } catch (error) {
      return problemOf(error);
    }
    forgetStoredIntake(intakeId);
    this.leave();
    this.explicit = true;
    this.ask("plate");
    return null;
  }

  /** Sends the failed save again. */
  retrySave(): void {
    if (this.writes && this.state.publishing.kind === "changed" && !this.writes.busy) {
      void this.refreshChangedDraft(this.writes);
    } else this.writes?.retry();
  }

  /** 065E: the seller pressed Publish on the card showing the draft's current revision. */
  async publish(revision = this.state.revision): Promise<void> {
    const { writes, publication } = this;
    const { save, reading, terms, files, uploads, publishing } = this.state;
    if (!writes || !publication || revision !== writes.currentRevision || this.state.destination) return;
    if (!["ready", "failed", "changed", "check_failed"].includes(publishing.kind)) return;
    const unsavedWork = reading || save !== "saved" || writes.busy;
    if (publishBlockers({ terms, files, filesSettled: !!uploads && !uploads.busy, unsavedWork }).length) return;
    await publication.publish(revision);
    if (this.publication !== publication || publication.state.kind !== "changed") return;
    await this.refreshChangedDraft(writes);
  }

  private async refreshChangedDraft(writes: DraftWrites): Promise<void> {
    // Never approve the same stale snapshot again. Refresh before enabling another click.
    this.update({ save: "saving" });
    try {
      await writes.refresh();
    } catch {
      if (this.writes === writes && !this.state.destination) this.update({ save: "failed" });
    }
  }

  private chooseCar(plate: string, askPriceNow: boolean): void {
    this.leaveCar();
    this.update({ plate, lookingUp: true });
    this.remember();
    if (askPriceNow) this.ask("starting_price");
    void this.lookUp(plate);
  }

  /** Ends the current car, keeping the log: its draft stays saved, its answers are dropped. */
  private leaveCar(): void {
    this.generation += 1;
    this.stopWrites();
    const { entries, save } = this.state;
    this.state = { ...EMPTY, entries, save: save === "disabled" ? "disabled" : "none" };
  }

  private stopWrites(): void {
    this.writes?.stop();
    this.writes = null;
    this.copy = null;
    this.described = false;
    this.publication = null;
    this.uploads?.stop();
    this.uploads = null;
  }

  private async lookUp(plate: string): Promise<void> {
    const isCurrent = this.claim();
    try {
      const lookup = await lookUpPlate(plate);
      if (!isCurrent()) return;
      if (!LISTABLE.has(lookup.outcome) || !lookup.car) return this.refuseCar({ status: 422, code: lookup.outcome, request_id: null });
      this.update({ car: lookup.car, lookingUp: false });
      if (!isPersonalImport(lookup.car)) this.copy = new ListingCopy(writeListingText, () => this.state.title ?? { he: "", en: "" }, () => {});
      this.say({ kind: "car", plate, car: lookup.car, lookup });
      this.startWrites();
      this.askNext();
    } catch (error) {
      if (isCurrent()) this.refuseCar(problemOf(error));
    }
  }

  /** The car cannot be sold here: the plate and everything typed for it are let go. */
  private refuseCar(problem: Problem): void {
    this.leaveCar();
    storeIntake(null);
    this.say({ kind: "problem", problem });
    this.ask("plate", true);
  }

  /** ADR 017: an explicit sale by a signed-in seller saves privately; a bare lookup never does. */
  private startWrites(): void {
    const { plate, car, save } = this.state;
    if (!plate || !car || !this.explicit || this.writes || save === "disabled" || this.account === undefined) return;
    if (!this.account) {
      if (save !== "sign_in") this.say({ kind: "sign_in" });
      this.update({ save: "sign_in" });
      this.remember();
      return;
    }
    const isCurrent = this.claim();
    this.writes = new DraftWrites(plate, (outcome) => {
      if (isCurrent()) this.written(outcome);
    });
    this.update({ save: "saving" });
    this.writes.queue(this.typedTerms());
    void this.writes.start();
  }

  /** The terms typed for this car so far, which the first save sends. The registry's reading is
   * not sent: it never beats km the seller's draft already holds (B3). */
  private typedTerms(): IntakeTerms {
    const { terms, readingSource } = this.state;
    const sent = TERM_FIELDS.filter((field) => terms[field] !== undefined && !(field === "mileage" && readingSource === "registry"));
    return Object.fromEntries(sent.map((field) => [field, terms[field]]));
  }

  private written(outcome: WriteOutcome): void {
    switch (outcome.kind) {
      case "saved":
        return this.adopt(outcome.draft);
      case "destination":
        this.showDestination(outcome.destination);
        this.publication ??= this.newPublication(outcome.destination.id);
        void this.publication.resume(outcome.destination);
        return;
      case "refused":
        return outcome.field ? this.refuseTerm(outcome.field, outcome.problem) : this.refuseCar(outcome.problem);
      case "disabled":
        this.stopWrites();
        this.update({ save: "disabled" });
        this.say({ kind: "writes_off" });
        return;
      case "sign_in":
        this.stopWrites();
        this.update({ save: "sign_in" });
        this.say({ kind: "sign_in" });
        return;
      case "failed":
        this.update({ save: "failed" });
        this.askNext();
    }
  }

  /** The server's draft: its terms fill what this tab has not changed, then defaults apply. */
  private adopt(draft: SellDraftOut): void {
    const writes = this.writes!;
    const terms = { ...this.state.terms };
    for (const field of TERM_FIELDS) {
      const saved = draft.terms[field];
      if (!writes.isUnsaved(field)) {
        if (saved == null) delete terms[field];
        else Object.assign(terms, { [field]: saved });
      }
    }
    const defaults = Object.fromEntries(Object.entries(DEFAULT_TERMS).filter(([field]) => terms[field as TermField] === undefined));
    // Km the draft holds that are not the registry's reading are the draft's own.
    const ownKm = this.state.readingSource === "registry" && terms.mileage !== undefined && terms.mileage !== registryKm(this.state.car);
    this.update({
      terms: { ...terms, ...defaults }, intakeId: draft.id, files: draft.files ?? [], revision: writes.currentRevision,
      save: writes.busy ? "saving" : "saved", title: draft.title,
      manualTitle: writes.isUnsaved("title_overrides") ? this.state.manualTitle : manualTitleOf(draft),
      ...(ownKm && { readingSource: null }),
    });
    if (!this.uploads) {
      this.startUploads(writes, draft);
      if (draft.files?.some((file) => file.purpose === "gallery")) {
        this.update({ photosAsked: true, filesSettled: true });
      }
    }
    this.publication ??= this.newPublication(draft.id);
    this.describeOnce(draft);
    this.remember();
    if (Object.keys(defaults).length) writes.queue(defaults);
    this.askNext();
  }

  /** One queue for the draft's files, from its first save until the car is left. A resumed
   * meter's km count as read from it only when they came from a meter. */
  private startUploads(writes: DraftWrites, draft: SellDraftOut): void {
    const { readingSource, terms, car } = this.state;
    const queue = new UploadQueue({
      draftId: draft.id,
      revision: writes,
      storedFiles: draft.files ?? [],
      resumedMeterKm: readingSource === "meter" ? (terms.mileage ?? null) : null,
      readFiles: () => writes.refresh(),
    });
    queue.follow(registryKm(car), (reading) => this.filesSettled(reading));
    queue.subscribe(() => {
      if (this.uploads === queue) this.update({ uploads: queue.read(), revision: writes.currentRevision });
    });
    this.uploads = queue;
    this.update({ uploads: queue.read() });
  }

  private refuseTerm(field: TermField, problem: Problem): void {
    const terms = { ...this.state.terms };
    delete terms[field];
    this.update({ terms, readingSource: field === "mileage" ? null : this.state.readingSource });
    this.say({ kind: "problem", problem });
    if (field === "starting_price" || field === "mileage") this.ask(field, true);
  }

  /** A bare amount answers the question asked, or the field its unit names. */
  private fillAmount(words: string): boolean {
    const amount = amountIn(words)!;
    const field = amount.unit === "km" ? "mileage" : amount.unit === "ils" ? "starting_price" : this.state.asked;
    if (!field) return false;
    if (!this.state.plate) {
      this.say({ kind: "problem", problem: { status: 422, code: "plate_required_first", request_id: null } });
      this.ask("plate", true);
      return true;
    }
    if (field === "mileage") this.setMileage(amount.value, "typed");
    else this.setPrice(amount.value);
    this.askNext();
    return true;
  }

  private setPrice(price: number): void {
    const code = startingPriceProblem(price);
    if (code) return this.refuseLocally("starting_price", code);
    this.setTerms({ starting_price: price });
  }

  private setMileage(km: number, source: ReadingSource): void {
    const code = mileageProblem(km, registryKm(this.state.car));
    if (code) return this.refuseLocally("mileage", code);
    this.update({ readingSource: source });
    this.setTerms({ mileage: km });
    this.remember();
  }

  private withdrawMeterReading(): void {
    const km = registryKm(this.state.car);
    if (km !== null) return this.startFromRegistry(km);
    const terms = { ...this.state.terms };
    delete terms.mileage;
    this.update({ terms, readingSource: null });
    this.writes?.queue({ mileage: null });
    this.remember();
  }

  /** B3: a car with a last-test reading starts from it instead of a km question, once the saved
   * draft's own km are known, so a saved reading is never replaced. Said once; saved like typed km. */
  private useRegistryKm(): void {
    const { car, terms, readingSource, intakeId } = this.state;
    const km = registryKm(car);
    const draftKnown = this.account !== undefined && (!this.writes || intakeId !== null);
    if (!car || isPersonalImport(car) || km === null || terms.mileage !== undefined || !draftKnown) return;
    if (readingSource !== "registry") this.say({ kind: "registry_mileage", km, date: car.last_test_date ?? null });
    this.startFromRegistry(km);
  }

  private startFromRegistry(km: number): void {
    this.update({ terms: { ...this.state.terms, mileage: km }, readingSource: "registry" });
    this.saveDraft({ mileage: km }, null, true);
    this.remember();
  }

  private refuseLocally(field: AskedField, code: string): void {
    this.say({ kind: "problem", problem: { status: 422, code, request_id: null } });
    this.ask(field, true);
  }

  private setTerms(change: IntakeTerms): void {
    this.showTerms(change);
    this.saveDraft(change, null, change.mileage !== undefined);
  }

  private showTerms(change: IntakeTerms): void {
    this.update({ terms: { ...this.state.terms, ...change }, ...(this.writes && { save: "saving" as const }) });
    for (const [field, value] of Object.entries(change)) this.say({ kind: "value", field: field as TermField, value });
    // A visitor's terms wait in the tab for the save after sign-in, whenever they were typed.
    this.remember();
  }

  /** 065E: saves a change. When `rewrite`, the listing's description is written again first and
   * goes with it in the same revision; a failed writer leaves the last saved text. */
  private saveDraft(change: DraftChange, instruction: string | null, rewrite: boolean): void {
    const { writes, copy } = this;
    const { plate, intakeId } = this.state;
    const km = change.mileage ?? this.state.terms.mileage;
    if (!writes) return;
    if (rewrite && copy && plate && intakeId && km != null) {
      this.described = true;
      const isCurrent = this.claim();
      this.update({ save: "saving" });
      void writes.together(async () => {
        await copy.request(plate, km, instruction);
        const text = isCurrent() && copy.result.kind === "written" ? copy.current() : null;
        return text ? { description: text.description } : {};
      }).then(() => {
        if (isCurrent() && !writes.busy && this.state.save === "saving") this.update({ save: "saved" });
      });
    }
    if (Object.keys(change).length) {
      this.update({ save: "saving" });
      writes.queue(change);
    }
  }

  /** The first description, once the draft is saved with a reading; a saved one is the base. */
  private describeOnce(draft: SellDraftOut): void {
    if (this.described || !this.copy) return;
    if (draft.description) {
      this.described = true;
      this.copy.adopt({ title: draft.title, description: draft.description });
    } else if (this.state.terms.mileage !== undefined) {
      this.described = true;
      this.saveDraft({}, null, true);
    }
  }

  /** 065E: the card is up (a saved car, its price and a photo) and the draft can still change. */
  private cardEditable(): boolean {
    const { intakeId, car, terms, destination, files } = this.state;
    const shown = intakeId && car && terms.starting_price !== undefined && files.some((file) => file.purpose === "gallery");
    return Boolean(shown && this.writes && !destination && !this.publication?.locked);
  }

  /** 065E: a change the seller asked for on the card, read without the parser. Its terms, title
   * and rewritten description go in one revision. False when the words ask nothing of the card. */
  private editCard(words: string): boolean {
    const { car } = this.state;
    const edit = readCardEdit(words, car && !isPersonalImport(car) ? car : null);
    const asksSomething = Object.keys(edit.terms).length || edit.title || edit.copyInstruction || edit.emphasis.length || edit.unsupported.length;
    if (!asksSomething) return false;
    for (const claim of edit.unsupported) this.say({ kind: "unsupported", ...claim });
    if (edit.emphasis.length) this.update({ emphasis: edit.emphasis });
    if (edit.title) this.update({ manualTitle: { ...this.state.manualTitle, ...edit.title } });
    const terms = this.allowedTerms(edit.terms);
    if (terms.mileage !== undefined) this.update({ readingSource: "typed" });
    if (Object.keys(terms).length) this.showTerms(terms);
    if (edit.title) {
      if (edit.title.he) this.copy?.editByHand("title", "he", edit.title.he);
      if (edit.title.en) this.copy?.editByHand("title", "en", edit.title.en);
    }
    const change: DraftChange = { ...terms, ...(edit.title && { title_overrides: edit.title }) };
    this.saveDraft(change, edit.copyInstruction, edit.copyInstruction !== null || terms.mileage !== undefined);
    return true;
  }

  /** The terms of a card edit that pass the same checks as typed ones; each refusal is said. */
  private allowedTerms(terms: IntakeTerms): IntakeTerms {
    const allowed = { ...terms };
    const refusals: [keyof IntakeTerms, string | null][] = [
      ["starting_price", allowed.starting_price === undefined ? null : startingPriceProblem(allowed.starting_price)],
      ["mileage", allowed.mileage === undefined ? null : mileageProblem(allowed.mileage, registryKm(this.state.car))],
    ];
    for (const [field, code] of refusals) {
      if (!code) continue;
      delete allowed[field];
      this.say({ kind: "problem", problem: { status: 422, code, request_id: null } });
    }
    return allowed;
  }

  private newPublication(listingId: string): Publication {
    const isCurrent = this.claim();
    return new Publication(listingId, (publishing, destination) => {
      if (!isCurrent()) return;
      if (destination) this.showDestination(destination);
      this.update({ publishing });
      // Converted, the draft is a listing: this tab no longer has a car to come back to.
      if (this.published()) storeIntake(null);
    });
  }

  /** The draft is a listing already (a reload, or a write after Publish): its status is read
   * back, and nothing is sent. */
  private showDestination(destination: ListingDestinationOut): void {
    const first = this.state.destination?.id !== destination.id;
    storeIntake(null);
    this.update({ destination, asked: null, save: "none" });
    if (first) this.say({ kind: "destination", destination });
  }

  /** One sell-parser call for words that are more than a number. */
  private async parse(text: string): Promise<Problem | null> {
    const isCurrent = this.claim();
    const { asked } = this.state;
    const sent = this.parserDraft();
    this.update({ reading: true });
    try {
      const answer = await sendSellTurn({ text, draft: sent, asked: asked ? [asked] : [] });
      if (!isCurrent()) return null;
      // Reading ends first, so the question that follows the answer is no longer held back.
      this.update({ reading: false });
      this.understood(answer, sent);
      return null;
    } catch (error) {
      if (!isCurrent()) return null;
      this.update({ reading: false });
      this.askNext();
      return problemOf(error);
    }
  }

  private parserDraft(): SellDraft {
    const { plate, terms } = this.state;
    const duration = terms.duration === "custom" ? undefined : terms.duration;
    return Object.fromEntries(Object.entries({ ...terms, duration, plate: plate ?? undefined }).filter(([, value]) => value !== undefined));
  }

  /** The parser's reading of the message: a new plate starts a new car. Only the terms the
   * message changed apply, so the old car's values never reach the new one. */
  private understood(answer: SellTurnOut, sent: SellDraft): void {
    const plate = answer.draft.plate ?? null;
    if (plate !== null && plate !== this.state.plate) this.chooseCar(plate, false);
    const base = sent;
    const valueProblems = new Set(answer.problems.map((problem) => problem.field));
    for (const { field, code } of answer.problems.filter((problem) => problem.field !== "plate")) {
      this.say({ kind: "problem", problem: { status: 422, code, request_id: null } });
      if (field === "starting_price" || field === "mileage") this.ask(field, true);
    }
    const explicit: IntakeTerms = {};
    const { starting_price, mileage } = answer.draft;
    const editingCard = this.cardEditable();
    if (starting_price != null && starting_price !== base.starting_price && !valueProblems.has("starting_price")) {
      if (editingCard) explicit.starting_price = starting_price;
      else this.setPrice(starting_price);
    }
    if (mileage != null && mileage !== base.mileage && !valueProblems.has("mileage")) {
      if (editingCard) explicit.mileage = mileage;
      else this.setMileage(mileage, "typed");
    }
    if (answer.draft.reserve_price != null && answer.draft.reserve_price !== base.reserve_price) explicit.reserve_price = answer.draft.reserve_price;
    if (answer.draft.duration != null && answer.draft.duration !== base.duration) explicit.duration = answer.draft.duration;
    const terms = editingCard ? this.allowedTerms(explicit) : explicit;
    if (terms.mileage !== undefined) this.update({ readingSource: "typed" });
    if (Object.keys(terms).length) this.setTerms(terms);
    this.askNext();
  }

  /** The next question, asked once: the price, then photos with the optional licence and meter,
   * then the kilometres once files have settled without a reading. Optional terms are never asked. */
  private askNext(): void {
    const { plate, destination, reading } = this.state;
    // The parser or the resumed draft may still bring the answer; they ask once they arrive.
    if (!plate || destination || reading || this.awaitingDraft()) return;
    this.useRegistryKm();
    const { terms, photosAsked, filesSettled, mileageAsked } = this.state;
    if (terms.starting_price === undefined) return this.ask("starting_price");
    if (!photosAsked) {
      this.update({ photosAsked: true, asked: null });
      this.say({ kind: "ask", topic: "photos" });
      return;
    }
    if (filesSettled && terms.mileage === undefined && !mileageAsked) {
      this.update({ mileageAsked: true });
      this.ask("mileage");
      return;
    }
    if (this.state.asked && terms[this.state.asked] !== undefined) this.update({ asked: null });
  }

  private awaitingDraft(): boolean {
    return this.writes !== null && this.state.intakeId === null && this.state.save === "saving";
  }

  /** Asks for `field` once; `again` repeats the question after a refused answer. */
  private ask(field: AskedField | "plate", again = false): void {
    const asked = field === "plate" ? null : field;
    const current = field === "plate" ? this.lastAskedPlate() : this.state.asked === field;
    if (current && !again) return;
    this.update({ asked });
    this.say({ kind: "ask", topic: field });
  }

  private lastAskedPlate(): boolean {
    const last = this.state.entries.at(-1);
    return last?.kind === "ask" && last.topic === "plate";
  }

  /** Keeps this tab's car for a reload or a sign-in return; terms only until the first save.
   * A car that became a listing is not kept. */
  private remember(): void {
    const { plate, intakeId, terms, readingSource } = this.state;
    if (!plate || this.account === undefined || this.published()) return;
    storeIntake({
      account: this.account, plate, intakeId, terms: this.account ? {} : terms, ...(readingSource && { readingSource }),
    });
  }

  /** Until the session is known, neither: the account decides which car may come back. */
  private resumeOrAskPlate(): void {
    if (this.account === undefined) return;
    const isCurrent = this.claim();
    const askUnlessResumed = () => {
      if (isCurrent() && !this.state.plate) this.ask("plate");
    };
    const reading = this.resume();
    if (reading) void reading.then(askUnlessResumed);
    else askUnlessResumed();
  }

  /** A reload or sign-in return: the car this tab was selling, for the same visitor or account,
   * while its saved draft is still open. Sell never starts a draft from a stored plate alone.
   * Returns the read of the saved draft when there is one to wait for. */
  private resume(): Promise<void> | undefined {
    const stored = readStoredIntake();
    if (!stored || this.account === undefined) return;
    if (stored.account !== null && stored.account !== this.account) {
      storeIntake(null);
      return;
    }
    if (!stored.intakeId) {
      this.resumeCar(stored);
      return;
    }
    const isCurrent = this.claim();
    return this.isOpenDraft(stored.intakeId).then((open) => {
      // The seller named a car or left while the draft was read: theirs wins.
      if (open && isCurrent() && !this.state.plate) this.resumeCar(stored);
    });
  }

  private resumeCar(stored: StoredIntake): void {
    this.chooseCar(stored.plate, false);
    this.update({ readingSource: stored.readingSource ?? null });
    if (Object.keys(stored.terms).length) this.update({ terms: stored.terms });
  }

  /** Whether the stored draft is still the seller's open draft. One that became a listing, or is
   * gone, is forgotten; with no answer it stays stored for the next visit, unresumed. */
  private async isOpenDraft(draftId: string): Promise<boolean> {
    try {
      if ((await getSellDraft(draftId)).kind === "intake") return true;
    } catch (error) {
      if (!DRAFT_GONE.has(problemOf(error).status)) return false;
    }
    storeIntake(null);
    return false;
  }
}
